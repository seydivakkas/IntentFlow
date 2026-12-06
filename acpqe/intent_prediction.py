"""M02: closed taxonomy, bounded local inference, explicit heuristic fallback."""
from .contracts import INTENTS, IntentResult, strict_json, PipelineError, words
from .templates import INTENT, fill_labels
import math

CUES = {
    "clarify": ("nedir", "açıkla", "anlamadım", "ne", "explain", "what"),
    "summarize": ("özetle", "özet", "summarize", "summary"),
    "compare": ("karşılaştır", "fark", "compare"),
    "transform": ("çevir", "dönüştür", "rewrite", "translate"),
    "verify": ("doğrula", "kontrol", "verify", "check"),
    "expand": ("detay", "ayrıntı", "genişlet", "detail"),
    "next_step": ("sonraki", "devam", "next"),
    "alternative": ("alternatif", "başka", "alternative"),
    "practice": ("örnek", "çöz", "alıştırma", "example", "practice")
}
NEXT = {"clarify": "practice", "practice": "verify", "summarize": "expand",
        "compare": "alternative", "transform": "verify", "verify": "next_step",
        "expand": "practice", "next_step": "verify", "alternative": "compare"}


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
