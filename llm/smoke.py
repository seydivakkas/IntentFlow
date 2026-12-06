"""Run real inference on a pre-provisioned local model; never download anything."""
import argparse
from pathlib import Path
import json
import sys

from .config import Settings, FoundationError
from .runtime import LocalModel
from .offline import blocked_attempts, install_guard
from .acceptance import evaluate_runs

DEFAULT_PROMPT = "İkili arama algoritması nedir? Türkçe iki kısa cümleyle açıkla."


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    if not 1 <= args.runs <= 20:
        parser.error("--runs 1..20")
    try:
        install_guard()
        settings = Settings.load(args.config)
        with LocalModel(settings, args.config.absolute().parent) as model:
            outputs = [model.generate([{"role": "user", "content": DEFAULT_PROMPT}]) for _ in range(args.runs)]
            gate = evaluate_runs([r.metrics for r in outputs], settings.TARGET_P95_MS,
                                 blocked_attempts(), settings.N_GPU_LAYERS != 0)
            report = {"model_loaded": True, "load": model.load_metrics,
                "runs": [{"text": r.text, "metrics": r.metrics} for r in outputs],
                "python_network_attempts_blocked": blocked_attempts(),
                "sample_count": len(outputs), **gate}
            print(json.dumps(report, ensure_ascii=False, indent=2))
            return 0 if gate["automated_checks_passed"] else 1
    except FoundationError as exc:
        print(json.dumps({"model_loaded_or_run_failed": True, "error_code": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    except (RuntimeError, ValueError, OSError):
        print(json.dumps({"error_code": "SMOKE_SETUP_OR_MEASUREMENT_FAILED"}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
