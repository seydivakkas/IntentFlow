#!/usr/bin/env python3
"""Explicit local paired-model benchmark; never downloads or changes model files.

Use a disposable Studio workspace; conversations and model runs persist locally.
"""
import argparse
import hashlib
import json
import time
import urllib.request
import uuid
from pathlib import Path
from statistics import median
from math import ceil

BASE = "http://127.0.0.1:8000"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
HEADERS = {"x-intentflow-client": "local", "Content-Type": "application/json"}


def request(path, body=None, method=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, headers=HEADERS, method=method)
    return OPENER.open(req, timeout=600)


def api(path, body=None, method=None):
    with request(path, body, method) as resp:
        return json.load(resp)


def stream(cid, query):
    start = time.perf_counter()
    first = ready = None
    event = None
    result = None
    with request(f"/v1/conversations/{cid}/messages/stream",
                 {"query": query, "request_key": uuid.uuid4().hex}) as resp:
        for raw in resp:
            line = raw.decode("utf-8").rstrip("\r\n")
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: "):
                value = json.loads(line[6:])
                if event == "answer_snapshot" and value.get("text") and first is None:
                    first = (time.perf_counter() - start) * 1000
                elif event == "answer_ready":
                    ready = (time.perf_counter() - start) * 1000
                elif event == "error":
                    raise RuntimeError(value.get("error_code", "STREAM_ERROR"))
                elif event == "done":
                    result = value
                    break
    if result is None:
        raise RuntimeError("STREAM_INCOMPLETE")
    return result, first, ready, (time.perf_counter() - start) * 1000


def summary(values):
    values = sorted(v for v in values if isinstance(v, (int, float)))
    return {"n": len(values), "median": median(values) if values else None,
            "p95": values[ceil(.95 * len(values)) - 1] if values else None}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--model-2b", required=True, help="Exact installed Ollama model name")
    p.add_argument("--model-4b", required=True, help="Exact installed Ollama model name")
    p.add_argument("--queries", required=True, type=Path, help="JSON array of at least 30 distinct strings")
    p.add_argument("--profile", choices=["fast", "balanced", "quality"], default="balanced")
    p.add_argument("--output", required=True, type=Path)
    p.add_argument("--confirm-local-writes", action="store_true", required=True,
                   help="Confirm config changes and benchmark conversations in disposable local workspace")
    args = p.parse_args()
    queries = json.loads(args.queries.read_text(encoding="utf-8"))
    if (not isinstance(queries, list) or len(queries) < 30 or
            not all(isinstance(q, str) and q.strip() for q in queries) or len(set(queries)) != len(queries)):
        p.error("Provide at least 30 distinct nonempty query strings")
    registry = api("/v1/models")
    installed = {x["name"]: x for x in registry["ollama"]}
    names = [args.model_2b, args.model_4b]
    if len(set(names)) != 2 or any(n not in installed for n in names):
        p.error("Select two distinct exact installed Ollama names; no automatic pull")
    original = api("/v1/config")
    profile = next(x["patch"] for x in api("/v1/runtime/performance")["profiles"] if x["id"] == args.profile)
    restore = {k: original[k] for k in profile}
    restore.update({k: original[k] for k in ("MODEL_PROVIDER", "OLLAMA_MODEL", "MODEL_PATH", "TEMPERATURE", "TOP_P", "SEED")})
    evidence = {"profile": args.profile, "models": [installed[n] for n in names],
                "query_set_sha256": hashlib.sha256(args.queries.read_bytes()).hexdigest(),
                "sampling": {k: original[k] for k in ("TEMPERATURE", "TOP_P", "SEED")},
                "note": "Sequential paired workload; first model run flagged separately, cold status not guaranteed. No semantic-quality scores.",
                "runs": []}
    try:
        for model in names:
            configured = api("/v1/config", dict(profile, MODEL_PROVIDER="ollama", OLLAMA_MODEL=model), "PUT")
            if configured.get("reload_error"):
                raise RuntimeError(configured["reload_error"])
            for index, query in enumerate(queries):
                cid = api("/v1/conversations", {"consent": False})["id"]
                row = {"model": model, "index": index, "first_in_sequence": index == 0,
                       "config_id": configured["config"]["config_hash"], "conversation_id": cid}
                try:
                    turn, ttft, ready, total = stream(cid, query)
                    row.update(status=turn["status"], ttft_ms=ttft, answer_ready_ms=ready,
                               wall_ms=total, model_runs=turn.get("model_runs", []),
                               suggestions=len(turn.get("suggestions", [])))
                    observed = api("/v1/runtime/performance")
                    row["running_models"] = observed.get("running", [])
                    row["gpu_devices"] = observed.get("gpus")
                except Exception as exc:
                    row.update(status="error", error_type=type(exc).__name__)
                evidence["runs"].append(row)
                args.output.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
    finally:
        # Restore configuration, not Ollama's transient residency; do not delete user's data.
        api("/v1/config", restore, "PUT")
    evidence["summary"] = []
    for model in names:
        rows = [r for r in evidence["runs"] if r["model"] == model and not r["first_in_sequence"] and r["status"] == "complete"]
        evidence["summary"].append({"model": model, "successful_nonfirst_turns":len(rows),
            **{k:summary([r.get(k) for r in rows]) for k in ("ttft_ms", "answer_ready_ms", "wall_ms")}})
    args.output.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
