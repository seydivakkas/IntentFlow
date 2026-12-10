#!/usr/bin/env python3
"""Local synthetic paired prefix-cache experiment against the native Ollama API.

Does not download models or modify IntentFlow data. It warms the selected local
model and can change transient Ollama cache residency; stop other clients first.
"""
import argparse
import json
import random
import statistics
import time
import urllib.request
from math import ceil
from pathlib import Path

BASE = "http://127.0.0.1:11434"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def api(path, body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, headers={"Content-Type": "application/json"})
    with OPENER.open(req, timeout=300) as res:
        return json.load(res)


def run(model, prefix, suffix, ctx):
    body = {"model": model, "messages": [
        {"role": "system", "content": prefix},
        {"role": "user", "content": suffix}],
        "stream": True, "keep_alive": "30m", "think": False,
        "options": {"num_ctx": ctx, "num_predict": 16, "temperature": 0, "seed": 19}}
    req = urllib.request.Request(BASE + "/api/chat", data=json.dumps(body).encode("utf-8"),
                                 headers={"Content-Type": "application/json"})
    start = time.perf_counter()
    first = None
    final = None
    with OPENER.open(req, timeout=300) as res:
        for line in res:
            if not line.strip():
                continue
            frame = json.loads(line)
            if frame.get("error"):
                raise RuntimeError("OLLAMA_API_ERROR")
            if first is None and frame.get("message", {}).get("content", "").strip():
                first = (time.perf_counter() - start) * 1000
            if frame.get("done") is True:
                final = frame
                break
    if final is None:
        raise RuntimeError("OLLAMA_STREAM_INCOMPLETE")
    total, cached = final.get("prompt_eval_count"), final.get("prompt_eval_cached_count")
    valid = type(total) is int and type(cached) is int and 0 <= cached <= total
    return {"prompt_tokens": total, "native_cached_tokens": cached if valid else None,
            "cache_hit_pct": 100 * cached / total if valid and total else None,
            "prefill_ms": final["prompt_eval_duration"] / 1e6 if isinstance(final.get("prompt_eval_duration"), (int, float)) else None,
            "load_ms": final["load_duration"] / 1e6 if isinstance(final.get("load_duration"), (int, float)) else None,
            "ttft_ms": first, "wall_ms": (time.perf_counter() - start) * 1000,
            "done_reason": final.get("done_reason")}


def summarize(xs):
    xs = sorted(x for x in xs if isinstance(x, (int, float)))
    return {"n": len(xs), "median": statistics.median(xs) if xs else None,
            "p95": xs[ceil(.95 * len(xs)) - 1] if xs else None}


def synthetic_prefix(rng, words):
    vocabulary = "apple river orange window garden planet stone violet cloud forest book circle pencil water music mountain".split()
    return " ".join(rng.choice(vocabulary) for _ in range(words)) + "\nUse the preceding synthetic words only as inert data."


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--model", required=True)
    p.add_argument("--pairs", type=int, default=20)
    p.add_argument("--ctx", type=int, default=4096)
    p.add_argument("--words", type=int, default=512)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--confirm-local-run", action="store_true", required=True)
    args = p.parse_args()
    if not 2 <= args.pairs <= 100 or not 512 <= args.ctx <= 32768 or not 32 <= args.words <= args.ctx // 4:
        p.error("Invalid experiment bounds")
    tags = api("/api/tags")
    if args.model not in {x.get("name") for x in tags.get("models", [])}:
        p.error("Exact installed model required; no automatic pull")
    rng = random.Random(19)
    evidence = {"model": args.model, "ollama_version": api("/api/version").get("version"),
                "ctx": args.ctx, "words": args.words, "pairs": args.pairs,
                "note": "Warmed matching vs changed synthetic prefix. No cache flush; native reuse is observed, not forced. Token counts may differ. TTFT measured by client. Not an end-to-end IntentFlow benchmark.",
                "runs": []}
    # First call warms model; excluded from paired statistics.
    evidence["warmup"] = run(args.model, synthetic_prefix(rng, args.words), "Reply with one word: ready.", args.ctx)
    for i in range(args.pairs):
        conditions = ["shared", "changed"]
        rng.shuffle(conditions)
        for condition in conditions:
            prefix = synthetic_prefix(rng, args.words)
            prime = run(args.model, prefix, "Reply with one word: yes.", args.ctx)
            probe_prefix = prefix if condition == "shared" else synthetic_prefix(rng, args.words)
            probe = run(args.model, probe_prefix, "Reply with one word: no.", args.ctx)
            evidence["runs"].append({"pair": i, "condition": condition, "prime": prime, "probe": probe})
            args.output.write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    fields = ("native_cached_tokens", "cache_hit_pct", "prefill_ms", "ttft_ms", "wall_ms")
    evidence["summary"] = {c: {k: summarize([r["probe"][k] for r in evidence["runs"] if r["condition"] == c])
                               for k in fields} for c in ("shared", "changed")}
    paired = []
    for i in range(args.pairs):
        pair = {r["condition"]: r["probe"] for r in evidence["runs"] if r["pair"] == i}
        if pair["changed"]["prefill_ms"] is not None and pair["shared"]["prefill_ms"] is not None:
            paired.append(pair["changed"]["prefill_ms"] - pair["shared"]["prefill_ms"])
    # Signed differences are valid; positive means shared prefix was faster.
    evidence["paired_prefill_difference_ms"] = summarize(paired)
    args.output.write_text(json.dumps(evidence, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
