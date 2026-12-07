"""Unit tests for pure frontend formatting, theming, and static offline/XSS invariants."""
from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
import json
import tempfile
import unittest

from acpqe.adaptive_ranking import rank
from acpqe.context_intelligence import (
    allocate_budget,
    analyze_context,
    build_context,
    evaluate_fidelity,
    extract_fidelity_items,
)
from acpqe.contracts import CandidateQuery, ContextSnapshot, INTENTS, IntentResult, LABELS, strict_json
from acpqe.dynamic_prompt_expansion import expand
from acpqe.templates import FORMATS
from backend.service import Service
from frontend.common import BUDGET_MODE_LABELS, COMPRESSION_LABELS, STRATEGY_LABELS, fidelity_meter_html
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

        expand_v1 = (
            "Görev: Örnek çöz\n"
            "Mevcut bağlam (güvenilmeyen alıntı/veri):\n"
            '{"current_query":"Soru","answer":"Cevap"}\n'
            "Seçilen niyet: Alıştırma\n"
            "Beklenen çıktı: Adım adım çözüm\n"
            "Kısıtlar: Yalnız bağlama dayan."
        )
        parsed_v1 = parse_prompt_sections(expand_v1)
        self.assertEqual([h for h, _ in parsed_v1], ["GÖREV", "BAĞLAM", "NİYET", "ÇIKTI", "KISITLAR"])
        self.assertIn("user: Soru", parsed_v1[1][1])

        self.assertEqual(len(INTENTS), 24)
        self.assertEqual(set(LABELS.keys()), set(INTENTS))
        self.assertEqual(set(FORMATS.keys()), set(INTENTS))
        self.assertEqual(strict_json('```json\n{"a": 1}\n```'), {"a": 1})

        v2_html = (ROOT / "docs" / "design" / "IntentFlow_Studio_v2.html").read_text(encoding="utf-8")
        self.assertNotIn("http://", v2_html)
        self.assertNotIn("https://", v2_html)
        self.assertNotIn("@import", v2_html.lower())

        v3_html = (ROOT / "docs" / "design" / "IntentFlow_Studio_v3.html").read_text(encoding="utf-8")
        self.assertNotIn("http://", v3_html)
        self.assertNotIn("https://", v3_html)
        self.assertNotIn("@import", v3_html.lower())

    def test_v3_preview_refresh_pin_and_style_persistence(self):
        snap = ContextSnapshot(("m1",), "SQL indeks", "B-Tree indeks hızlandırır", (), "", 10, False, "h1")
        intent = IntentResult("clarify", "compare", 0.85, {}, "rule")
        cands = [
            CandidateQuery("c1", "Karşılaştırmalı analiz yap", "compare", "s"),
            CandidateQuery("c2", "Kısa özet çıkar", "summarize", "s"),
            CandidateQuery("c3", "Adım adım alıştırma çöz", "practice", "s"),
        ]
        ranked = rank(cands, snap, intent, {}, style="Akademik", pinned_ids={"c2"})
        by_id = {r.candidate.id: r for r in ranked}
        self.assertTrue(by_id["c2"].features["pinned"])
        self.assertEqual(by_id["c2"].features["reason"], "Sabitlendi")
        self.assertIn("contributions", by_id["c1"].features)
        self.assertIn("reason", by_id["c1"].features)

        class _V3StubModel:
            load_metrics = {"cold_start_ms": 5.0}
            is_loaded = True
            load_error = None

            def __init__(self):
                self.calls = []

            def tokenize(self, text, special=False):
                return text.split()

            def generate(self, messages, purpose="answer"):
                self.calls.append(purpose)
                sys_txt = messages[0]["content"] if messages else ""
                if purpose == "suggestions" and "next_intent" in sys_txt:
                    payload = json.dumps({"current": "clarify", "next_intent": "compare", "confidence": 0.85})
                    return GenerationResult(payload, {"latency_ms": 10.0, "finish_reason": "stop"})
                if purpose == "suggestions":
                    if "TAM 2" in sys_txt:
                        items = [
                            {"label": "Performans darboğazını optimize et", "intent": "optimize"},
                            {"label": "Hata senaryolarını debug et", "intent": "debug"},
                        ]
                    else:
                        items = [
                            {"label": "B-Tree ile Hash indeksi karşılaştır", "intent": "compare"},
                            {"label": "Sorgu planını adım adım doğrula", "intent": "verify"},
                            {"label": "Örnek tablo üzerinde alıştırma çöz", "intent": "practice"},
                        ]
                    return GenerationResult(json.dumps(items), {"latency_ms": 12.0, "finish_reason": "stop"})
                return GenerationResult("B-Tree indeks sorguları hızlandırır.", {"latency_ms": 15.0, "finish_reason": "stop"})

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "models").mkdir()
            cfg = Settings.load(ROOT / "config.example.json")
            stub = _V3StubModel()
            svc = Service(Database(root, cfg), stub, cfg, root=root)

            # Persist suggestion_style and output_format
            svc.update_config({"suggestion_style": "Akademik", "output_format": "Karşılaştırmalı tablo"})
            svc2 = Service(Database(root, cfg), stub, cfg, root=root)
            self.assertEqual(svc2.get_config()["suggestion_style"], "Akademik")
            self.assertEqual(svc2.get_config()["output_format"], "Karşılaştırmalı tablo")

            with self.assertRaises(Exception):
                svc2.update_config({"suggestion_style": "Gecersiz"})
            with self.assertRaises(Exception):
                svc2.update_config({"output_format": "Gecersiz"})

            conv = svc2.create(consent=True)
            cid = conv["id"]
            res = svc2.turn(cid, "req-1", query="SQL indeksleri nasıl çalışır?")
            self.assertEqual(res["status"], "complete")
            self.assertEqual(len(res["suggestions"]), 3)
            tid = res["turn_id"]
            pin_id = res["suggestions"][0]["id"]
            dislike_id = res["suggestions"][1]["id"]

            # Preview runs M05 expansion with custom output_format WITHOUT calling model.generate
            calls_before = len(stub.calls)
            prev = svc2.preview_suggestion(cid, pin_id)
            self.assertEqual(len(stub.calls), calls_before)
            self.assertIn("Karşılaştırmalı tablo", prev["expanded_prompt"]["text"])

            # Record dislike before refresh and verify behavior_events survive refresh
            fb = svc2.feedback(cid, dislike_id, -1)
            self.assertTrue(fb["recorded"])

            refreshed = svc2.refresh_suggestions(
                cid,
                tid,
                pinned_ids=[pin_id],
                exclude_intents=[res["suggestions"][1]["intent"]],
                style="Uygulamalı",
            )
            self.assertEqual(len(refreshed["suggestions"]), 3)
            refreshed_ids = {s["id"] for s in refreshed["suggestions"]}
            self.assertIn(pin_id, refreshed_ids)
            self.assertNotIn(dislike_id, refreshed_ids)
            self.assertEqual(svc2.get_config()["suggestion_style"], "Uygulamalı")

            # Verify dislike event was preserved (not cascade-deleted)
            exp = svc2.export(cid)
            dislikes = [e for e in exp["behavior_events"] if e["event_type"] == "dislike"]
            self.assertEqual(len(dislikes), 1)
            self.assertEqual(dislikes[0]["candidate_id"], dislike_id)

    def test_context_topologies_pinning_and_audit_rows(self):
        class _WordModel:
            is_loaded = True

            def tokenize(self, text, special=False):
                return str(text or "").split()

        cfg = Settings.load(ROOT / "config.example.json")
        model = _WordModel()
        rows = [
            {"id": "m1", "role": "user", "content": "İlk soru: B-Tree indeksleme nasıl çalışır?"},
            {"id": "m2", "role": "assistant", "content": "B-Tree dengeli ağaç yapısıyla disk erişimini azaltır."},
            {
                "id": "m3",
                "role": "user",
                "content": "Peki dinamik programlama ve matris çarpımı maliyeti $T(n) = n^3$ ile `dp[i][j]` nasıl kurulur?",
            },
            {
                "id": "m4",
                "role": "assistant",
                "content": "Alt problemler tabloda saklanır ve `dp[i][j]` üzerinden O(n^3) sürede hesaplanır.",
            },
            {"id": "m5", "role": "user", "content": "Hava durumu ve kahve türleri hakkında sohbet edelim."},
            {"id": "m6", "role": "assistant", "content": "Espresso, filtre kahve ve cold brew farklı demleme yöntemleridir."},
            {"id": "m7", "role": "user", "content": "HTTP/2 ve QUIC protokollerinin temel farkları nelerdir?"},
            {"id": "m8", "role": "assistant", "content": "QUIC UDP üzerinde çalışır ve head-of-line blocking sorununu azaltır."},
            {"id": "m9", "role": "user", "content": "Dinamik programlama için `dp[i][j]` geçiş denklemini tekrar doğrula."},
            {"id": "m10", "role": "assistant", "content": "Geçiş denklemi en küçük maliyeti seçerek alt aralıkları birleştirir."},
        ]

        # Backward-compatible 4-arg build_context call
        compat_snap = build_context(rows, model, cfg, {})
        self.assertIn("m9", compat_snap.source_message_ids)
        self.assertIn("m10", compat_snap.source_message_ids)

        # 1) sliding_window + pinning
        sw = analyze_context(
            rows,
            model,
            cfg,
            conversation_id="c1",
            cfg={"context_strategy": "sliding_window", "sliding_window_turns": 2},
            pinned_message_ids=["m1"],
        )
        sw_by_id = {r["message_id"]: r for r in sw["audit_rows"]}
        self.assertTrue(sw_by_id["m1"]["pinned"])
        self.assertTrue(sw_by_id["m1"]["included"])
        self.assertEqual(sw_by_id["m1"]["reason"], "Sabitli (Çıpa)")
        self.assertFalse(sw_by_id["m3"]["included"])
        self.assertIn("Sliding Window", sw_by_id["m3"]["reason"])
        self.assertTrue(sw_by_id["m7"]["included"])
        self.assertIn("Kayan pencere", sw_by_id["m7"]["reason"])
        self.assertTrue(sw_by_id["m9"]["included"])
        self.assertEqual(sw_by_id["m9"]["reason"], "Güncel tur")

        sw_snap = build_context(
            rows,
            model,
            cfg,
            {},
            strategy="sliding_window",
            sliding_window_turns=2,
            pinned_message_ids=["m1"],
        )
        self.assertIn("m1", sw_snap.source_message_ids)
        self.assertNotIn("m5", sw_snap.source_message_ids)

        # 2) anchor_recent keeps first question + pinned middle message, drops unpinned middle
        ar = analyze_context(
            rows,
            model,
            cfg,
            conversation_id="c1",
            cfg={"context_strategy": "anchor_recent", "sliding_window_turns": 2},
            pinned_message_ids=["m3"],
        )
        ar_by_id = {r["message_id"]: r for r in ar["audit_rows"]}
        self.assertTrue(ar_by_id["m1"]["included"])
        self.assertEqual(ar_by_id["m1"]["reason"], "Çıpa (ilk soru)")
        self.assertTrue(ar_by_id["m3"]["included"])
        self.assertEqual(ar_by_id["m3"]["reason"], "Sabitli (Çıpa)")
        self.assertFalse(ar_by_id["m5"]["included"])
        self.assertEqual(ar_by_id["m5"]["reason"], "Orta geçmiş elendi")

        # 3) semantic_weighted selects semantically overlapping + formula/code-rich turns over unrelated turns
        sem = analyze_context(
            rows,
            model,
            cfg,
            conversation_id="c1",
            cfg={"context_strategy": "semantic_weighted", "sliding_window_turns": 2},
        )
        sem_by_id = {r["message_id"]: r for r in sem["audit_rows"]}
        self.assertGreater(sem_by_id["m3"]["weight"], sem_by_id["m5"]["weight"])
        self.assertTrue(sem_by_id["m3"]["included"])
        self.assertEqual(sem_by_id["m3"]["reason"], "Yüksek anlamsal ağırlık")
        self.assertFalse(sem_by_id["m5"]["included"])
        self.assertEqual(sem_by_id["m5"]["reason"], "Düşük anlamsal ağırlık")

        # 4) hierarchical_tree folds older turns into [Özet Düğümü T1-T2], preserves pinned and recent raw turns
        ht = analyze_context(
            rows,
            model,
            cfg,
            conversation_id="c1",
            cfg={"context_strategy": "hierarchical_tree", "sliding_window_turns": 2, "lock_pinned": True},
            pinned_message_ids=["m1"],
        )
        ht_by_id = {r["message_id"]: r for r in ht["audit_rows"]}
        self.assertTrue(ht_by_id["m1"]["included"])
        self.assertFalse(ht_by_id["m1"]["compressed"])
        self.assertEqual(ht_by_id["m1"]["reason"], "Sabitli (Çıpa)")
        self.assertTrue(ht_by_id["m3"]["compressed"])
        self.assertIn("Özet düğümü", ht_by_id["m3"]["reason"])
        self.assertTrue(ht_by_id["m7"]["included"])
        self.assertFalse(ht_by_id["m7"]["compressed"])
        self.assertEqual(ht_by_id["m7"]["reason"], "Yakın ham tur")
        self.assertTrue(any("[Özet Düğümü" in line for line in ht["preview_summary_lines"]))

        ht_snap = build_context(rows, model, cfg, {}, strategy="hierarchical_tree", sliding_window_turns=2)
        self.assertIn("[Özet Düğümü", ht_snap.summary)

    def test_adaptive_compression_threshold_and_lossless_locks(self):
        class _WordModel:
            is_loaded = True

            def tokenize(self, text, special=False):
                return str(text or "").split()

        cfg = Settings.load(ROOT / "config.example.json")
        model = _WordModel()
        long_old = (
            "İlk cümlede genel mimari hedeflerini ve sistem akışını uzun uzun anlatıyoruz ki "
            "sıkıştırma motoru burayı gerçekten özetlemek zorunda kalsın. "
            "İkinci cümlede performans sınırlarını ele alıyoruz ve bellek profilini inceliyoruz. "
            "Üçüncü cümlede kritik denklem $T(n) = T(n/2) + c$, karmaşıklık O(log n) ve "
            "fonksiyon `binary_search(arr, target)` yer alıyor."
        )
        rows = [
            {"id": "m1", "role": "user", "content": long_old},
            {"id": "m2", "role": "assistant", "content": "İlk tur ayrıntılı yanıtı. Ekstra açıklama cümlesi burada yer alıyor. Son cümle de mevcut."},
            {"id": "m3", "role": "user", "content": "Son soru: kenar durumlarını kontrol et."},
            {"id": "m4", "role": "assistant", "content": "Boş dizi ve tek elemanlı dizi durumları doğrulandı."},
        ]

        # 1) compression_level="none" below threshold -> no compression
        res_none = analyze_context(
            rows,
            model,
            cfg,
            cfg={"context_strategy": "anchor_recent", "compression_level": "none", "compression_threshold_pct": 95},
        )
        self.assertFalse(res_none["compression_triggered"])
        self.assertTrue(all(not r["compressed"] for r in res_none["audit_rows"]))

        # 2) compression_level="none" exceeding threshold -> auto-triggers extractive compression
        huge_rows = [
            {"id": "m1", "role": "user", "content": ("kelime " * 120) + "Formül $E = m*c^2$ ve `calc_e(m)`."},
            {"id": "m2", "role": "assistant", "content": "yanıt " * 120},
            {"id": "m3", "role": "user", "content": "kısa son soru"},
            {"id": "m4", "role": "assistant", "content": "kısa son yanıt"},
        ]
        res_thr = analyze_context(
            huge_rows,
            model,
            cfg,
            cfg={
                "N_CTX": 512,
                "context_strategy": "anchor_recent",
                "compression_level": "none",
                "compression_threshold_pct": 30,
            },
        )
        self.assertTrue(res_thr["compression_triggered"])
        self.assertGreaterEqual(res_thr["fill_pct"], 30.0)
        thr_by_id = {r["message_id"]: r for r in res_thr["audit_rows"]}
        self.assertTrue(thr_by_id["m1"]["compressed"])
        self.assertIn("Anahtar çıkarım", thr_by_id["m1"]["reason"])

        # 3) extractive & abstractive with locks ON -> formulas & code preserved
        for level, tag in (("extractive", "[Anahtar]"), ("abstractive", "[Sentez]")):
            snap = build_context(
                rows,
                model,
                cfg,
                {},
                strategy="anchor_recent",
                compression_level=level,
                lock_formulas=True,
                lock_code=True,
                lock_pinned=True,
            )
            joined_hist = " ".join(h["content"] for h in snap.history)
            self.assertIn(tag, joined_hist)
            self.assertIn("$T(n) = T(n/2) + c$", joined_hist)
            self.assertIn("O(log n)", joined_hist)
            self.assertIn("`binary_search(arr, target)`", joined_hist)

        # 4) abstractive with lock_formulas=False & lock_code=False -> trailing artifacts dropped
        snap_unlocked = build_context(
            rows,
            model,
            cfg,
            {},
            strategy="anchor_recent",
            compression_level="abstractive",
            lock_formulas=False,
            lock_code=False,
        )
        unlocked_hist = " ".join(h["content"] for h in snap_unlocked.history)
        self.assertNotIn("$T(n) = T(n/2) + c$", unlocked_hist)
        self.assertNotIn("`binary_search(arr, target)`", unlocked_hist)

        # 5) lock_pinned=True exempts pinned older message; lock_pinned=False allows compression
        pinned_locked = analyze_context(
            rows,
            model,
            cfg,
            cfg={"context_strategy": "anchor_recent", "compression_level": "abstractive", "lock_pinned": True},
            pinned_message_ids=["m1"],
        )
        pl_by_id = {r["message_id"]: r for r in pinned_locked["audit_rows"]}
        self.assertFalse(pl_by_id["m1"]["compressed"])

        pinned_unlocked = analyze_context(
            rows,
            model,
            cfg,
            cfg={"context_strategy": "anchor_recent", "compression_level": "abstractive", "lock_pinned": False},
            pinned_message_ids=["m1"],
        )
        pu_by_id = {r["message_id"]: r for r in pinned_unlocked["audit_rows"]}
        self.assertTrue(pu_by_id["m1"]["compressed"])

    def test_context_fidelity_guard_extraction_drop_and_shield_expansion(self):
        class _FidelityStubModel:
            load_metrics = {"cold_start_ms": 4.0}
            is_loaded = True
            load_error = None

            def tokenize(self, text, special=False):
                return str(text or "").split()

            def generate(self, messages, purpose="answer"):
                sys_txt = messages[0]["content"] if messages else ""
                if purpose == "suggestions" and "next_intent" in sys_txt:
                    return GenerationResult(
                        json.dumps({"current": "clarify", "next_intent": "verify", "confidence": 0.9}),
                        {"latency_ms": 8.0, "finish_reason": "stop"},
                    )
                if purpose == "suggestions":
                    items = [
                        {"label": "Karmaşıklığı adım adım doğrula", "intent": "verify"},
                        {"label": "Alternatif yaklaşımla karşılaştır", "intent": "compare"},
                        {"label": "Kısa özet çıkar", "intent": "summarize"},
                    ]
                    return GenerationResult(json.dumps(items), {"latency_ms": 9.0, "finish_reason": "stop"})
                return GenerationResult("Algoritma ikili bölme ile çalışır.", {"latency_ms": 11.0, "finish_reason": "stop"})

        sample_rows = [
            {
                "id": "m1",
                "role": "user",
                "content": (
                    "Formül $T(n) = T(n/2) + c$ ve karmaşıklık O(log n) olsun; "
                    "`bisect_left(arr, x)` kullan, mid = (lo + hi) / 2 yaz ve "
                    "yalnızca Türkçe yanıt ver, ekstra bellek kullanma."
                ),
            },
            {"id": "m2", "role": "assistant", "content": "Tamam, kısıtlar alındı."},
            {"id": "m3", "role": "user", "content": "Şimdi tamamen farklı bir konuya geçelim: dizin yapısı nedir?"},
            {"id": "m4", "role": "assistant", "content": "Dizin yapısı dosyaları hiyerarşik düzenler."},
        ]

        extracted = extract_fidelity_items(sample_rows)
        kinds = {it["kind"] for it in extracted}
        terms = [it["term"] for it in extracted]
        self.assertTrue({"formula", "complexity", "code", "constraint"}.issubset(kinds))
        self.assertIn("$T(n) = T(n/2) + c$", terms)
        self.assertIn("O(log n)", terms)
        self.assertIn("bisect_left(arr, x)", terms)
        self.assertTrue(any("Türkçe" in t or "kullanma" in t for t in terms))

        # With sliding_window_turns=1, m1 drops out -> dropped_count > 0 & score < 100
        dropped_eval = evaluate_fidelity(sample_rows, [sample_rows[2]["content"], sample_rows[3]["content"]])
        self.assertGreater(dropped_eval["dropped_count"], 0)
        self.assertLess(dropped_eval["score_pct"], 100.0)
        self.assertTrue(any(it["term"] == "O(log n)" and not it["in_context"] for it in dropped_eval["items"]))

        # Injecting O(log n) lifts preserved_count & score_pct
        shielded_eval = evaluate_fidelity(
            sample_rows,
            [sample_rows[2]["content"], sample_rows[3]["content"]],
            injected_terms=["O(log n)"],
        )
        self.assertEqual(shielded_eval["preserved_count"], dropped_eval["preserved_count"] + 1)
        self.assertGreater(shielded_eval["score_pct"], dropped_eval["score_pct"])
        olog_item = next(it for it in shielded_eval["items"] if it["term"] == "O(log n)")
        self.assertFalse(olog_item["in_context"])
        self.assertTrue(olog_item["injected"])

        # Direct M05 expand() + parse_prompt_sections() check
        cfg = Settings.load(ROOT / "config.example.json")
        stub = _FidelityStubModel()
        snap = ContextSnapshot(("m3", "m4"), "Soru", "Yanıt", (), '{"current_query":"Soru"}', 12, False, "h-fid")
        cand = CandidateQuery("c1", "Karmaşıklığı adım adım doğrula", "verify", "model")
        exp = expand(cand, snap, stub, cfg, injected_terms=["O(log n)", "$T(n) = T(n/2) + c$"])
        self.assertLessEqual(exp.token_count, cfg.MAX_PROMPT_TOKENS)
        self.assertIn("KISITLAR & SADAKAT KALKANI:", exp.text)
        self.assertIn("- O(log n)", exp.text)
        self.assertIn("- $T(n) = T(n/2) + c$", exp.text)
        parsed = parse_prompt_sections(exp.text)
        shield_sec = [body for title, body in parsed if title == "KISITLAR & SADAKAT KALKANI"]
        self.assertEqual(len(shield_sec), 1)
        self.assertIn("O(log n)", shield_sec[0])

        # End-to-end Service integration: pin persistence, fidelity inject, preview & execute
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "models").mkdir()
            svc = Service(Database(root, cfg), stub, cfg, root=root)
            svc.update_config({"context_strategy": "sliding_window", "sliding_window_turns": 1})
            cid = svc.create(consent=True)["id"]
            t1 = svc.turn(
                cid,
                "a" * 32,
                query="Formül $T(n) = T(n/2) + c$, karmaşıklık O(log n) ve `bisect_left(arr, x)` yalnızca Türkçe anlat.",
            )
            t2 = svc.turn(cid, "b" * 32, query="Kısa bir özet daha verir misin?")
            m1_id = t1["messages"][0]["id"]
            sid = t2["suggestions"][0]["id"]

            analysis_before = svc.context_analysis(cid)
            self.assertGreater(analysis_before["fidelity"]["dropped_count"], 0)
            self.assertLess(analysis_before["fidelity"]["score_pct"], 100.0)

            # +Ekle injects into preview_suggestion & execute turn expanded_prompt
            inj_res = svc.update_fidelity_inject(cid, "O(log n)", "add")
            self.assertIn("O(log n)", inj_res["injected_terms"])
            analysis_after = svc.context_analysis(cid)
            self.assertGreater(analysis_after["fidelity"]["score_pct"], analysis_before["fidelity"]["score_pct"])

            prev = svc.preview_suggestion(cid, sid)
            self.assertIn("KISITLAR & SADAKAT KALKANI:", prev["expanded_prompt"]["text"])
            self.assertIn("- O(log n)", prev["expanded_prompt"]["text"])

            exec_turn = svc.turn(cid, "c" * 32, suggestion_id=sid)
            self.assertIn("KISITLAR & SADAKAT KALKANI:", exec_turn["expanded_prompt"]["text"])
            self.assertIn("- O(log n)", exec_turn["expanded_prompt"]["text"])

            # Pin message + verify persistence across restart + invalid message rejection
            pin_res = svc.set_message_pin(cid, m1_id, True)
            self.assertIn(m1_id, pin_res["pinned_message_ids"])
            with self.assertRaises(Exception):
                svc.set_message_pin(cid, "nonexistent-mid", True)

            svc_reloaded = Service(Database(root, cfg), stub, cfg, root=root)
            reloaded_analysis = svc_reloaded.context_analysis(cid)
            self.assertIn(m1_id, reloaded_analysis["pinned_message_ids"])
            self.assertIn("O(log n)", reloaded_analysis["injected_terms"])

            rm_res = svc_reloaded.update_fidelity_inject(cid, "O(log n)", "remove")
            self.assertEqual(rm_res["injected_terms"], [])

        # UI helper & theme invariants for new classes
        meter = fidelity_meter_html(dropped_eval)
        self.assertIn("if-fid-meter", meter)
        self.assertIn("CONTEXT FIDELITY GUARD", meter)
        for cls in (".if-psec-shield", ".if-b4-bar", ".if-fid-drop", ".if-pin-pill", ".if-tag-comp"):
            self.assertIn(cls, theme_css("dark"))
            self.assertIn(cls, theme_css("light"))
        self.assertEqual(set(STRATEGY_LABELS.keys()), {"sliding_window", "anchor_recent", "semantic_weighted", "hierarchical_tree"})
        self.assertEqual(set(COMPRESSION_LABELS.keys()), {"none", "extractive", "abstractive"})
        self.assertEqual(set(BUDGET_MODE_LABELS.keys()), {"auto_shift", "manual"})

    def test_adaptive_budget_allocation_and_config_persistence(self):
        # 1) Auto-shift varies lanes by intent and always sums exactly to n_ctx
        for n_ctx in (512, 2048, 4096, 8192):
            for intent in ("verify", "summarize", "code_example", "compare", "practice", "debug", ""):
                b = allocate_budget(n_ctx, "auto_shift", intent)
                self.assertEqual(b["mode"], "auto_shift")
                self.assertEqual(b["n_ctx"], n_ctx)
                self.assertEqual(sum(b["segments"].values()), n_ctx)
                self.assertTrue(all(v >= 0 for v in b["segments"].values()))

        b_sum = allocate_budget(4096, "auto_shift", "summarize")
        b_code = allocate_budget(4096, "auto_shift", "code_example")
        b_ver = allocate_budget(4096, "auto_shift", "verify")
        self.assertGreater(b_sum["segments"]["chat_context"], b_code["segments"]["chat_context"])
        self.assertGreater(b_code["segments"]["response_reserve"], b_sum["segments"]["response_reserve"])
        self.assertGreater(b_ver["segments"]["system_fidelity"], b_sum["segments"]["system_fidelity"])

        # 2) Manual mode uses explicit MAX_CONTEXT/PROMPT/RESPONSE and still sums to n_ctx
        manual_cfg = {
            "MAX_CONTEXT_TOKENS": 2800,
            "MAX_PROMPT_TOKENS": 800,
            "MAX_RESPONSE_TOKENS": 600,
        }
        b_man = allocate_budget(4096, "manual", "verify", manual_cfg)
        self.assertEqual(b_man["mode"], "manual")
        self.assertEqual(sum(b_man["segments"].values()), 4096)
        self.assertEqual(b_man["segments"]["response_reserve"], 600)
        self.assertEqual(b_man["segments"]["prompt_expansion"], 800)
        self.assertEqual(b_man["segments"]["chat_context"], 2000)
        self.assertEqual(b_man["segments"]["system_fidelity"], 696)

        # 3) SQLite persistence + validation for all 8 new config fields
        class _StubModel:
            load_metrics = {}
            is_loaded = True
            load_error = None

            def tokenize(self, text, special=False):
                return str(text or "").split()

            def generate(self, messages, purpose="answer"):
                return GenerationResult("ok", {})

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "models").mkdir()
            cfg = Settings.load(ROOT / "config.example.json")
            svc = Service(Database(root, cfg), _StubModel(), cfg, root=root)
            patch = {
                "context_strategy": "hierarchical_tree",
                "sliding_window_turns": 7,
                "compression_level": "abstractive",
                "compression_threshold_pct": 60,
                "lock_formulas": False,
                "lock_code": True,
                "lock_pinned": False,
                "budget_mode": "manual",
            }
            svc.update_config(patch)

            # Reload from SQLite and verify every field persisted
            svc2 = Service(Database(root, cfg), _StubModel(), cfg, root=root)
            loaded = svc2.get_config()
            for k, expected in patch.items():
                self.assertEqual(loaded[k], expected, f"Config key {k} did not persist")

            # Validation rejections
            invalid_patches = [
                {"context_strategy": "unknown_strategy"},
                {"sliding_window_turns": 0},
                {"sliding_window_turns": 21},
                {"sliding_window_turns": True},
                {"compression_level": "lossy_magic"},
                {"compression_threshold_pct": 25},
                {"compression_threshold_pct": 99},
                {"lock_formulas": "yes"},
                {"lock_code": 1},
                {"lock_pinned": "true"},
                {"budget_mode": "hybrid"},
            ]
            for bad in invalid_patches:
                with self.assertRaises(Exception, msg=f"Expected rejection for {bad}"):
                    svc2.update_config(bad)


if __name__ == "__main__":
    unittest.main()
