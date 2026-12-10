"""M02: closed taxonomy, bounded local inference, explicit heuristic fallback."""
from .contracts import INTENTS, IntentResult, strict_json, PipelineError, words
from .templates import INTENT, fill_labels
import math

CUES = {
    "clarify": ("nedir", "açıkla", "anlamadım", "ne", "explain", "what"),
    "summarize": ("özetle", "özet", "summarize", "summary"),
    "compare": ("karşılaştır", "fark", "compare", "versus"),
    "transform": ("çevir", "dönüştür", "rewrite", "translate", "tablo"),
    "verify": ("doğrula", "kontrol", "verify", "check"),
    "expand": ("detay", "ayrıntı", "genişlet", "detail"),
    "next_step": ("sonraki", "devam", "next"),
    "alternative": ("alternatif", "başka", "alternative"),
    "practice": ("örnek", "çöz", "alıştırma", "example", "practice"),
    "debug": ("hata", "bug", "debug", "exception", "traceback"),
    "optimize": ("optimize", "hızlandır", "performans", "yavaş", "verimli"),
    "code_example": ("kod", "code", "snippet", "fonksiyon", "implement"),
    "architecture": ("mimari", "architecture", "tasarım", "katman", "yapı"),
    "tradeoff": ("artı", "eksi", "avantaj", "dezavantaj", "tradeoff"),
    "edge_cases": ("sınır", "edge", "uç", "istisna", "boş"),
    "test_cases": ("test", "unittest", "senaryo", "pytest", "doğrulama"),
    "security": ("güvenlik", "security", "xss", "sql", "zafiyet", "auth"),
    "step_by_step": ("adım", "rehber", "nasıl", "kurulum", "guide"),
    "deep_dive": ("derin", "iç", "mekanizma", "neden", "teori"),
    "real_world": ("gerçek", "prod", "üretim", "vaka", "senaryo"),
    "analogy": ("benzetme", "analoji", "basitçe", "günlük", "metafor"),
    "checklist": ("liste", "checklist", "madde", "hazırlık"),
    "troubleshoot": ("çalışmıyor", "açılmıyor", "sorun", "neden", "fix"),
    "refactor": ("refactor", "temizle", "düzenle", "okunabilir", "sadeleştir"),
}
NEXT = {
    "clarify": "practice",
    "practice": "verify",
    "summarize": "expand",
    "compare": "tradeoff",
    "transform": "verify",
    "verify": "next_step",
    "expand": "deep_dive",
    "next_step": "checklist",
    "alternative": "compare",
    "debug": "test_cases",
    "optimize": "tradeoff",
    "code_example": "edge_cases",
    "architecture": "security",
    "tradeoff": "next_step",
    "edge_cases": "test_cases",
    "test_cases": "verify",
    "security": "checklist",
    "step_by_step": "practice",
    "deep_dive": "real_world",
    "real_world": "architecture",
    "analogy": "clarify",
    "checklist": "verify",
    "troubleshoot": "debug",
    "refactor": "test_cases",
}


def heuristic(snapshot):
    tokens = words(snapshot.current_query)
    hits = {key: len(tokens & set(value)) for key, value in CUES.items()}
    current = max(INTENTS, key=lambda k: (hits[k], -INTENTS.index(k)))
    return IntentResult(current, NEXT[current], 0.55 if hits[current] else 0.3,
                        {"keyword_hits": hits, "fallback": True}, "heuristic")


def predict(snapshot, run, threshold=0.6):
    base = heuristic(snapshot)
    try:
        raw = run("intent", [{"role": "system", "content": fill_labels(INTENT[1], INTENTS)},
                             {"role": "user", "content": snapshot.summary}], "suggestions")
        if raw.metrics.get("finish_reason") != "stop":
            return base
        value = strict_json(raw.text)
        if not isinstance(value, dict) or set(value) != {"current", "next_intent", "confidence"}:
            raise ValueError("schema")
        c = value["confidence"]
        if value["current"] not in INTENTS or value["next_intent"] not in INTENTS or type(c) not in (int, float) or not math.isfinite(c) or not 0 <= c <= 1:
            raise ValueError("value")
        thr = max(0.0, min(1.0, float(threshold)))
        if c < thr:
            return base
        return IntentResult(value["current"], value["next_intent"], float(c),
                            {"keyword_hits": base.features["keyword_hits"], "threshold": thr,
                             "score_is_calibrated_probability": False}, "local_qwen")
    except (ValueError, TypeError, PipelineError):
        return base
