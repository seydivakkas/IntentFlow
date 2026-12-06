"""M02: closed taxonomy, bounded local inference, explicit heuristic fallback."""
from .contracts import INTENTS, IntentResult, words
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


def resolve(snapshot, value):
    """Use the shared follow-up response; never call the model from M02."""
    base = heuristic(snapshot)
    if not isinstance(value, dict):
        return base
    current, next_intent = value.get("current"), value.get("next_intent")
    confidence = value.get("confidence")
    if (current not in INTENTS or next_intent not in INTENTS
            or type(confidence) not in (int, float) or not 0.6 <= confidence <= 1
            or not math.isfinite(confidence)):
        return base
    return IntentResult(current, next_intent, float(confidence),
                        {"keyword_hits": base.features["keyword_hits"], "threshold": 0.6,
                         "score_is_calibrated_probability": False}, "local_qwen")
