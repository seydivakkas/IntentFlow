"""Conservative smoke gate: automated checks are not real-device acceptance."""
import math


def evaluate_runs(runs, target_ms, blocked, gpu_requested):
    if not runs or not math.isfinite(target_ms) or target_ms <= 0:
        raise ValueError("INVALID_SMOKE_INPUT")
    latencies = sorted(r["latency_ms"] for r in runs)
    if any(not math.isfinite(x) or x < 0 for x in latencies):
        raise ValueError("INVALID_LATENCY")
    p95 = latencies[math.ceil(0.95 * len(latencies)) - 1]
    failures = []
    if blocked:
        failures.append("PYTHON_NETWORK_ATTEMPT")
    if p95 > target_ms:
        failures.append("P95_TARGET_EXCEEDED")
    if any(r.get("finish_reason") != "stop" for r in runs):
        failures.append("INCOMPLETE_GENERATION")
    if gpu_requested and any(r.get("peak_vram_bytes_sampled") is None for r in runs):
        failures.append("GPU_MEMORY_EVIDENCE_MISSING")
    if any(r.get("peak_rss_bytes_sampled", 0) <= 0 for r in runs):
        failures.append("RSS_EVIDENCE_MISSING")
    return {"p95_latency_ms": p95, "p95_target_ms": target_ms,
            "p95_target_met": p95 <= target_ms,
            "automated_checks_passed": not failures,
            "failed_checks": failures,
            "native_network_observation": "not_measured_by_this_command",
            "real_acceptance": "pending_manual_answer_review_and_os_network_evidence"}
