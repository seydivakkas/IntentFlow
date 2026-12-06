"""Unit tests for pure frontend formatting, theming, and static offline/XSS invariants."""
from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
import json
import tempfile
import unittest

from acpqe.adaptive_ranking import rank
from acpqe.contracts import CandidateQuery, ContextSnapshot, INTENTS, IntentResult, LABELS, strict_json
from acpqe.templates import FORMATS
from backend.service import Service
from frontend.formatting import (
    backend_mode,
    dash,
    event_counts,
    find_prediction,
    find_snapshot,
    format_bytes,
    latest_expanded,
    latest_metrics,
    md_escape,
    mib,
    model_display_name,
    parse_prompt_sections,
    safe_html,
    short_hash,
)
from frontend.theme import theme_css
from llm import GenerationResult, Settings
from memory.database import Database

ROOT = Path(__file__).resolve().parent.parent


class FrontendUITests(unittest.TestCase):
    def test_md_escape_neutralizes_markdown_image(self):
        escaped = md_escape("![x](http://a)")
        self.assertNotIn("![", escaped)
        self.assertNotIn("](", escaped)

    def test_safe_html_escapes_script_newlines_and_markdown_tokens(self):
        out = safe_html("<script>alert(1)</script>\n$a [b](c) !*`_~:#")
        self.assertNotIn("<script>", out)
        self.assertNotIn("\n", out)
        self.assertIn("&#10;", out)
        for token in ("&#36;", "&#91;", "&#93;", "&#40;", "&#41;", "&#33;"):
            self.assertIn(token, out)

    def test_theme_css_modes_and_offline_invariants(self):
        for mode in ("dark", "light", "auto", "invalid"):
            css = theme_css(mode)
            self.assertTrue(css.startswith("<style>"))
            self.assertTrue(css.endswith("</style>"))
            self.assertNotIn("\n\n", css)
            self.assertNotIn("http", css.lower())
            self.assertNotIn("@import", css.lower())
            self.assertNotIn("url(", css.lower())
        self.assertIn("#0d8a7e", theme_css("light"))
        self.assertIn("#0d8a7e", theme_css("auto"))
        self.assertIn("#2dd4bf", theme_css("dark"))

    def test_backend_mode_and_model_display(self):
        self.assertEqual(backend_mode(SimpleNamespace(N_GPU_LAYERS=0)), "CPU")
        self.assertEqual(backend_mode(SimpleNamespace(N_GPU_LAYERS=-1)), "CUDA")
        self.assertEqual(backend_mode(SimpleNamespace(N_GPU_LAYERS=20)), "CUDA")
        self.assertEqual(
            model_display_name(SimpleNamespace(MODEL_PATH="models/MyModel-Q4.gguf", MODEL_VERSION="v1")),
            "MyModel-Q4",
        )
        self.assertEqual(
            model_display_name(SimpleNamespace(MODEL_PATH="", MODEL_VERSION="v1"), {"model": "fallback-m"}),
            "fallback-m",
        )
        self.assertEqual(format_bytes(None), "-")
        self.assertEqual(format_bytes(512 * 1048576), "512.0 MiB")
        self.assertEqual(format_bytes(2 * 1073741824), "2.00 GiB")
        self.assertEqual(dash(None), "-")
        self.assertEqual(dash("   "), "-")
        self.assertEqual(dash("ok"), "ok")
        self.assertEqual(short_hash(""), "-")

    def test_ranking_weights_and_runtime_stats(self):
        snap = ContextSnapshot(("m1",), "test query", "test answer", (), "", 10, False, "h1")
        intent = IntentResult("clarify", "practice", 0.8, {}, "rule")
        cands = [
            CandidateQuery("1", "a", "practice", "s"),
            CandidateQuery("2", "b", "compare", "s"),
            CandidateQuery("3", "c", "summarize", "s"),
        ]
        ranked = rank(cands, snap, intent, {})
        self.assertIn("weights", ranked[0].features)
        self.assertAlmostEqual(sum(ranked[0].features["weights"].values()), 1.0, places=6)

        ranked_custom = rank(
            cands,
            snap,
            intent,
            {},
            weights={"relevance": 0, "intent_affinity": 100, "learned": 0, "novelty": 0},
        )
        self.assertAlmostEqual(ranked_custom[0].features["weights"]["intent_affinity"], 1.0, places=6)
        self.assertEqual(ranked_custom[0].candidate.intent, "practice")

        class _StubModel:
            load_metrics = {"cold_start_ms": 12.5}
            is_loaded = True
            load_error = None
            def tokenize(self, text, special=False):
                return list(text.encode("utf-8"))
            def generate(self, messages, purpose="answer"):
                return GenerationResult("ok", {"latency_ms": 50.0, "tokens_per_second_end_to_end": 20.0})

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "models").mkdir()
            (root / "models" / "custom-test.gguf").write_bytes(b"GGUF" + b"\x00" * 16)
            cfg = Settings.load(ROOT / "config.example.json")
            svc = Service(Database(root, cfg), _StubModel(), cfg, root=root)

            models = svc.list_local_models()
            self.assertEqual(len(models["gguf"]), 1)
            self.assertEqual(models["gguf"][0]["path"], "models/custom-test.gguf")

            updated = svc.update_config({
                "MODEL_PATH": "models/custom-test.gguf",
                "TEMPERATURE": 0.4,
                "ranking_weights": {"relevance": 50, "intent_affinity": 20, "learned": 20, "novelty": 10},
            })
            self.assertEqual(updated["config"]["MODEL_PATH"], "models/custom-test.gguf")
            self.assertAlmostEqual(updated["config"]["TEMPERATURE"], 0.4, places=4)

            # Persistence across Service restart
            svc2 = Service(Database(root, cfg), _StubModel(), cfg, root=root)
            self.assertEqual(svc2.get_config()["MODEL_PATH"], "models/custom-test.gguf")
            self.assertAlmostEqual(svc2.get_config()["TEMPERATURE"], 0.4, places=4)

            # Invalid token budget rejected
            with self.assertRaises(Exception):
                svc2.update_config({"N_CTX": 1024, "MAX_CONTEXT_TOKENS": 900, "MAX_RESPONSE_TOKENS": 300})

            stats = svc2.runtime_stats()
            self.assertEqual(stats["conversation_count"], 0)
            self.assertEqual(stats["run_count"], 0)
            self.assertEqual(stats["load_metrics"]["cold_start_ms"], 12.5)
            self.assertTrue(stats["model_file_exists"])
            self.assertIn("ranking_weights", stats)

    def test_export_helpers(self):
        export = {
            "turns": [
                {"turn_id": "t1", "messages": [{"role": "user", "content": "ilk"}], "expanded_prompt": None},
                {
                    "turn_id": "t2",
                    "messages": [{"role": "user", "content": "örnek çöz"}],
                    "expanded_prompt": {"text": "GÖREV", "template_version": "expand.v1", "token_count": 42},
                },
            ],
            "context_snapshots": [
                {"id": "s1", "turn_id": "t1", "payload": json.dumps({"token_count": 10})},
                {"id": "s2", "turn_id": "t2", "payload": json.dumps({"token_count": 20, "truncated": False})},
            ],
            "intent_predictions": [
                {"id": "p2", "snapshot_id": "s2", "payload": json.dumps({"current": "clarify", "next_intent": "practice", "confidence": 0.8})},
            ],
            "behavior_events": [
                {"epoch": 0, "intent": "practice", "event_type": "impression"},
                {"epoch": 1, "intent": "practice", "event_type": "impression"},
                {"epoch": 1, "intent": "practice", "event_type": "click"},
                {"epoch": 1, "intent": "practice", "event_type": "like"},
                {"epoch": 1, "intent": "compare", "event_type": "dislike"},
            ],
        }
        snap = find_snapshot(export, "t2")
        self.assertEqual(snap["id"], "s2")
        self.assertEqual(snap["data"]["token_count"], 20)

        pred = find_prediction(export, "s2")
        self.assertEqual(pred["data"]["next_intent"], "practice")

        turn, expanded = latest_expanded(export)
        self.assertEqual(turn["turn_id"], "t2")
        self.assertEqual(expanded["token_count"], 42)

        counts = event_counts(export["behavior_events"], 1)
        self.assertEqual(counts["practice"], {"impressions": 1, "clicks": 1, "likes": 1, "dislikes": 0})
        self.assertEqual(counts["compare"]["dislikes"], 1)

        runs = [
            {"stage": "answer", "metadata": {"latency_ms": 120.5}},
            {"stage": "intent", "metadata": {"fixture_only": True}},
        ]
        self.assertEqual(latest_metrics(runs)["latency_ms"], 120.5)
        self.assertEqual(mib(None), "-")
        self.assertEqual(mib(1048576 * 512), "512 MiB")
        self.assertEqual(short_hash("abcdef1234567890", 6), "abcdef")

    def test_static_frontend_invariants(self):
        frontend_dir = ROOT / "frontend"
        for path in frontend_dir.rglob("*.py"):
            text = path.read_text(encoding="utf-8")
            self.assertNotIn("http://", text, f"External URL in {path}")
            self.assertNotIn("https://", text, f"External URL in {path}")
            self.assertNotIn("Qwen3.5-2B", text, f"Hardcoded model name in {path}")
            self.assertNotIn("Binary Search nedir?", text, f"Static demo query in {path}")
        for path in (frontend_dir / "views").glob("*.py"):
            text = path.read_text(encoding="utf-8")
            self.assertNotIn("unsafe_allow_html", text, f"Direct unsafe_allow_html in {path}")

    def test_parse_prompt_sections_and_v2_html_offline(self):
        prompt = "GÖREV\nÖrnek çöz\n\nBAĞLAM\nuser: test\n\nKISITLAR\nDil: Türkçe."
        sections = parse_prompt_sections(prompt)
        self.assertEqual(sections[0], ("GÖREV", "Örnek çöz"))
        self.assertEqual(sections[1], ("BAĞLAM", "user: test"))
        self.assertEqual(sections[2], ("KISITLAR", "Dil: Türkçe."))
        self.assertEqual(parse_prompt_sections("Düz metin"), [("PROMPT", "Düz metin")])
        self.assertEqual(parse_prompt_sections(""), [])

        self.assertEqual(len(INTENTS), 24)
        self.assertEqual(set(LABELS.keys()), set(INTENTS))
        self.assertEqual(set(FORMATS.keys()), set(INTENTS))
        self.assertEqual(strict_json('```json\n{"a": 1}\n```'), {"a": 1})

        v2_html = (ROOT / "docs" / "design" / "IntentFlow_Studio_v2.html").read_text(encoding="utf-8")
        self.assertNotIn("http://", v2_html)
        self.assertNotIn("https://", v2_html)
        self.assertNotIn("@import", v2_html.lower())


if __name__ == "__main__":
    unittest.main()
