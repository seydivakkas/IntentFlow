"""Live end-to-end turn benchmark against a running IntentFlow Studio + real Ollama.

Supports both blocking (/messages) and SSE streaming (/messages/stream) modes.
Prints RAW per-turn TTFT, answer_ready_s, full wall_s, and per-stage model_runs metrics.
Usage:
  python benchmarks/bench_live_turns.py [base_url]
  MODE=stream WARMUP=1 python benchmarks/bench_live_turns.py
"""
import json
import os
import statistics
import sys
import time
import urllib.request
import uuid

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3001"
MODE = os.environ.get("MODE", "stream")
HDR = {"Content-Type": "application/json", "x-intentflow-client": "local"}
QUERIES = [
    "Binary search nasıl çalışır?",
    "Explain what a hash table is in two sentences.",
    "SQL index nedir ve ne zaman kullanılır?",
    "Merge sort ile quicksort arasındaki fark nedir?",
    "What is the difference between a process and a thread?",
]


def call(method, path, body=None, timeout=600):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, headers=HDR, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def call_stream(path, body, timeout=600):
    data = json.dumps(body).encode()
    req = urllib.request.Request(BASE + path, data=data, headers={**HDR, "Accept": "text/event-stream"}, method="POST")
    t0 = time.perf_counter()
    ttft_s = None
    answer_ready_s = None
    complete_payload = None
    event_name = None
    with urllib.request.urlopen(req, timeout=timeout) as r:
        for raw_line in r:
            line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
            if line.startswith("event:"):
                event_name = line[6:].strip()
            elif line.startswith("data:"):
                payload = json.loads(line[5:].strip())
                now = time.perf_counter() - t0
                if event_name == "token" and ttft_s is None:
                    ttft_s = now
                elif event_name == "answer":
                    answer_ready_s = now
                elif event_name == "complete":
                    complete_payload = payload
                elif event_name == "error":
                    raise RuntimeError(f"SSE error: {payload}")
    wall_s = time.perf_counter() - t0
    return complete_payload, ttft_s, answer_ready_s, wall_s


health = call("GET", "/v1/health")
cfg = call("GET", "/v1/config")
print("MODE:", MODE)
print("MODEL:", health["runtime"]["active_model_name"])
print("N_GPU_LAYERS:", cfg["N_GPU_LAYERS"], "N_CTX:", cfg["N_CTX"], "tools_enabled:", cfg.get("tools_enabled"))
print("NUM_SUGGESTIONS:", cfg["NUM_SUGGESTIONS"])

if os.environ.get("WARMUP") == "1":
    wcid = call("POST", "/v1/conversations", {"consent": False})["id"]
    t0 = time.perf_counter()
    call("POST", f"/v1/conversations/{wcid}/messages", {"query": "Merhaba, kısa bir cümleyle cevap ver.", "request_key": uuid.uuid4().hex})
    print(f"WARMUP (not counted) wall_s={time.perf_counter() - t0:.2f}")

cid = call("POST", "/v1/conversations", {"consent": False})["id"]

walls = []
ttfts = []
answers = []
for i, q in enumerate(QUERIES, 1):
    if MODE == "stream":
        d, ttft_s, ans_s, wall = call_stream(
            f"/v1/conversations/{cid}/messages/stream",
            {"query": q, "request_key": uuid.uuid4().hex},
        )
        if ttft_s is not None:
            ttfts.append(ttft_s)
        if ans_s is not None:
            answers.append(ans_s)
    else:
        t0 = time.perf_counter()
        d = call("POST", f"/v1/conversations/{cid}/messages", {"query": q, "request_key": uuid.uuid4().hex})
        wall = time.perf_counter() - t0
        ttft_s = None
        ans_s = None
    walls.append(wall)
    ttft_str = f"{ttft_s:.2f}s" if ttft_s is not None else "N/A"
    ans_str = f"{ans_s:.2f}s" if ans_s is not None else "N/A"
    sugg_count = len(d.get("suggestions", [])) if d else 0
    print(f"--- TURN {i} status={d.get('status')} ttft={ttft_str} answer_ready={ans_str} wall_s={wall:.2f} suggs={sugg_count} query={q!r}")
    for r in d.get("model_runs", []):
        m = r.get("metadata", {})
        print(
            f"    stage={r.get('stage'):<22} latency_ms={m.get('latency_ms')} "
            f"ttft_ms={m.get('ttft_ms')} prompt_tok={m.get('prompt_tokens')} "
            f"comp_tok={m.get('completion_tokens')} tok_s={m.get('tokens_per_second_end_to_end')} finish={m.get('finish_reason')}"
        )

s = sorted(walls)
p95 = s[min(len(s) - 1, int(round(0.95 * (len(s) - 1))))]
print("SUMMARY wall_s per turn:", [round(w, 2) for w in walls])
print(f"SUMMARY wall n={len(walls)} mean={statistics.mean(walls):.2f}s median={statistics.median(walls):.2f}s max/p95(n=5)={p95:.2f}s")
if ttfts:
    print("SUMMARY ttft_s per turn:", [round(x, 2) for x in ttfts])
    print(f"SUMMARY ttft n={len(ttfts)} mean={statistics.mean(ttfts):.2f}s median={statistics.median(ttfts):.2f}s max={max(ttfts):.2f}s")
else:
    print("SUMMARY TTFT: N/A (stream=false)")
if answers:
    print("SUMMARY answer_ready_s per turn:", [round(x, 2) for x in answers])
    print(f"SUMMARY answer_ready n={len(answers)} mean={statistics.mean(answers):.2f}s median={statistics.median(answers):.2f}s max={max(answers):.2f}s")
