"""Run real inference on a pre-provisioned local model; never download anything."""
import argparse
from pathlib import Path
import json
import math
import sys

from .config import Settings, FoundationError
from .runtime import LocalModel
from .offline import blocked_attempts

DEFAULT_PROMPT = "İkili arama algoritması nedir? Türkçe iki kısa cümleyle açıkla."


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    if not 1 <= args.runs <= 20:
        parser.error("--runs 1..20")
    try:
        settings = Settings.load(args.config)
        with LocalModel(settings, args.config.resolve().parent) as model:
            outputs = [model.generate([{"role": "user", "content": DEFAULT_PROMPT}]) for _ in range(args.runs)]
            latencies = sorted(r.metrics["latency_ms"] for r in outputs)
            p95 = latencies[math.ceil(0.95 * len(latencies))-1]
            report = {"model_loaded": True, "load": model.load_metrics,
                "runs": [{"text": r.text, "metrics": r.metrics} for r in outputs],
                "p95_latency_ms": p95, "p95_target_ms": settings.TARGET_P95_MS,
                "p95_target_met": p95 <= settings.TARGET_P95_MS,
                "python_network_attempts_blocked": blocked_attempts(),
                "native_network_observation": "not_measured_by_this_command",
                "real_acceptance": "requires_manual_answer_review_and_os_network_evidence"}
            print(json.dumps(report, ensure_ascii=False, indent=2))
            return 0 if blocked_attempts() == 0 else 1
    except FoundationError as exc:
        print(json.dumps({"model_loaded_or_run_failed": True, "error_code": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
