#!/usr/bin/env python3
"""Read-only, local aggregate of Studio model_runs. No prompt or response export."""
import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import sqlite3
from statistics import median


def summarize(values):
    ordered = sorted(values)
    if not ordered:
        return {"n": 0, "median": None, "p95": None}
    return {
        "n": len(ordered),
        "median": round(median(ordered), 3),
        "p95": round(ordered[math.ceil(0.95 * len(ordered)) - 1], 3),
    }


def report(db, since=None):
    sql = "SELECT config_id, stage, metadata FROM model_runs"
    args = ()
    if since:
        sql += " WHERE created_at >= ?"
        args = (since,)
    groups = defaultdict(lambda: {"calls": 0, "times": defaultdict(list),
                                  "errors": Counter(), "outcomes": Counter(),
                                  "attempts": Counter()})
    fields = ("latency_ms", "first_visible_token_ms", "ollama_load_ms", "ollama_prefill_ms",
              "ollama_decode_ms", "ollama_decode_tokens_per_second",
              "prompt_tokens", "completion_tokens")
    for config, stage, payload in db.execute(sql, args):
        metrics = json.loads(payload)
        key = (config, metrics.get("provider", "unknown"), metrics.get("model", "unknown"), stage)
        g = groups[key]
        g["calls"] += 1
        for field in fields:
            v = metrics.get(field)
            if type(v) in (float, int) and math.isfinite(v) and v >= 0:
                g["times"][field].append(v)
        for field, bucket in (("candidate_validation_error", "errors"),
                              ("candidate_outcome", "outcomes"),
                              ("candidate_attempt", "attempts")):
            value = metrics.get(field)
            if value is not None:
                g[bucket][str(value)] += 1
    return [{
        "config_id": k[0], "provider": k[1], "model": k[2], "stage": k[3],
        "recorded_calls": g["calls"],
        "metrics": {field: summarize(g["times"][field]) for field in fields},
        "validation_errors": dict(g["errors"]),
        "candidate_outcomes": dict(g["outcomes"]),
        "candidate_attempts": dict(g["attempts"]),
    } for k, g in sorted(groups.items(), key=lambda item: tuple(map(str, item[0])))]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("--since", help="ISO timestamp matching stored UTC format")
    opts = parser.parse_args()
    uri = opts.database.resolve(strict=True).as_uri() + "?mode=ro"
    with sqlite3.connect(uri, uri=True) as db:
        result = report(db, opts.since)
    print(json.dumps({
        "scope": "recorded model calls only; includes candidate refresh calls; excludes unrecorded failures",
        "p95_method": "nearest rank; small samples unstable",
        "groups": result,
    }, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
