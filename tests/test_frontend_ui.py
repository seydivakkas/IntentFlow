"""Unit tests for pure frontend formatting, theming, and static offline/XSS invariants."""
from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
import json
import unittest

from frontend.formatting import (
    backend_mode,
    event_counts,
    find_prediction,
    find_snapshot,
    latest_expanded,
    latest_metrics,
    md_escape,
    mib,
    parse_prompt_sections,
    safe_html,
    short_hash,
)
from frontend.theme import theme_css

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
        self.assertIn("#08776c", theme_css("light"))
        self.assertIn("#08776c", theme_css("auto"))
        self.assertIn("#5eead4", theme_css("dark"))

    def test_backend_mode(self):
        self.assertEqual(backend_mode(SimpleNamespace(N_GPU_LAYERS=0)), "CPU")
        self.assertEqual(backend_mode(SimpleNamespace(N_GPU_LAYERS=-1)), "CUDA")
        self.assertEqual(backend_mode(SimpleNamespace(N_GPU_LAYERS=20)), "CUDA")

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
        self.assertEqual(mib(None), "—")
        self.assertEqual(mib(1048576 * 512), "512 MiB")
        self.assertEqual(short_hash("abcdef1234567890", 6), "abcdef")

    def test_static_frontend_invariants(self):
        frontend_dir = ROOT / "frontend"
        for path in frontend_dir.rglob("*.py"):
            text = path.read_text(encoding="utf-8")
            self.assertNotIn("http://", text, f"External URL in {path}")
            self.assertNotIn("https://", text, f"External URL in {path}")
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

        v2_html = (ROOT / "docs" / "design" / "IntentFlow_Studio_v2.html").read_text(encoding="utf-8")
        self.assertNotIn("http://", v2_html)
        self.assertNotIn("https://", v2_html)
        self.assertNotIn("@import", v2_html.lower())


if __name__ == "__main__":
    unittest.main()
