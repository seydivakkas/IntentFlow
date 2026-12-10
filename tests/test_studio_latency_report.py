import json
import sqlite3
import unittest

from scripts.studio_latency_report import report, summarize


class StudioLatencyReportTests(unittest.TestCase):
    def test_nearest_rank_and_empty(self):
        self.assertEqual(summarize([10, 20, 30, 100]), {"n": 4, "median": 25, "p95": 100})
        self.assertEqual(summarize([])["p95"], None)

    def test_grouping_missing_values_and_since(self):
        with sqlite3.connect(":memory:") as db:
            db.execute("CREATE TABLE model_runs(config_id, stage, metadata, created_at)")
            rows = [
                ("c1", "candidates", {"provider": "ollama", "model": "test", "latency_ms": 10,
                    "candidate_attempt": 1, "candidate_outcome": "fallback_completed"}, "2026-12-10"),
                ("c1", "candidates", {"provider": "ollama", "model": "test", "latency_ms": 20,
                    "candidate_attempt": 2, "candidate_validation_error": "CANDIDATE_TRUNCATED"}, "2026-12-10"),
                ("c1", "answer", {"provider": "ollama", "model": "test", "latency_ms": 40}, "2026-12-09"),
            ]
            db.executemany("INSERT INTO model_runs VALUES(?,?,?,?)",
                           [(c, s, json.dumps(m), d) for c, s, m, d in rows])
            result = report(db, "2026-12-10")
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["recorded_calls"], 2)
        self.assertEqual(result[0]["metrics"]["latency_ms"]["median"], 15)
        self.assertEqual(result[0]["metrics"]["ollama_load_ms"]["n"], 0)
        self.assertEqual(result[0]["candidate_attempts"], {"1": 1, "2": 1})
        self.assertEqual(result[0]["validation_errors"], {"CANDIDATE_TRUNCATED": 1})


if __name__ == "__main__":
    unittest.main()
