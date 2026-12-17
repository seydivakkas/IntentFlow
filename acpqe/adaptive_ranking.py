"""M04: deterministic local scoring. No candidate creation or mutation."""
from .contracts import RankedSuggestion, PipelineError, overlap

WEIGHTS = {
    "relevance": 0.30,
    "intent_affinity": 0.25,
    "learned": 0.35,
    "novelty": 0.10,
}

STYLE_PREFERRED = {
    "Akademik": {"verify", "compare", "expand", "deep_dive", "tradeoff"},
    "Uygulamalı": {"practice", "next_step", "code_example", "step_by_step", "debug"},
    "Dengeli": {"practice", "compare", "summarize", "clarify"},
}


def normalize_weights(raw=None):
    source = raw or WEIGHTS
    vals = {
        "relevance": max(0.0, float(source.get("relevance", 0.0))),
        "intent_affinity": max(0.0, float(source.get("intent_affinity", 0.0))),
        "learned": max(0.0, float(source.get("learned", 0.0))),
        "novelty": max(0.0, float(source.get("novelty", 0.0))),
    }
    total = sum(vals.values())
    if total <= 0:
        raise PipelineError("INVALID_RANKING_WEIGHTS")
    return {k: v / total for k, v in vals.items()}


def rank(
    candidates,
    snapshot,
    intent,
    stats,
    weights=None,
    min_observations=3,
    smoothing=4,
    style="Dengeli",
    pinned_ids=None,
):
    if len(candidates) != 3 or len({c.intent for c in candidates}) != 3:
        raise PipelineError("RANK_REQUIRES_THREE_DISTINCT")
    w = normalize_weights(weights)
    min_obs = max(1, int(min_observations))
    smooth = max(1, int(smoothing))
    pinned = set(pinned_ids or ())
    style_set = STYLE_PREFERRED.get(style, STYLE_PREFERRED["Dengeli"])
    scored = []
    for c in candidates:
        counts = stats.get(c.intent, {})
        impressions, clicks = counts.get("impressions", 0), counts.get("clicks", 0)
        likes, dislikes = counts.get("likes", 0), counts.get("dislikes", 0)
        n = impressions + likes + dislikes
        prior = 0.5
        learned = (clicks + likes + smooth / 2.0) / (n + smooth) if n >= min_obs else prior
        learned = max(0.0, min(1.0, learned))
        relevance = overlap(c.label, snapshot.current_query + " " + snapshot.answer)
        affinity = intent.confidence if c.intent == intent.next_intent else 0.25
        novelty = 1 - overlap(c.label, snapshot.current_query)
        contributions = {
            "relevance": round(w["relevance"] * relevance, 6),
            "intent_affinity": round(w["intent_affinity"] * affinity, 6),
            "learned": round(w["learned"] * learned, 6),
            "novelty": round(w["novelty"] * novelty, 6),
        }
        score = sum(contributions.values())
        is_pinned = c.id in pinned
        if is_pinned:
            reason = "Sabitlendi"
        elif n >= min_obs and learned > 0.60:
            reason = "Geçmiş tercihinize göre yükseldi"
        elif c.intent == intent.next_intent:
            reason = "Niyet geçişi eşleşti"
        elif c.intent in style_set:
            reason = f"{style} strateji önceliği"
        else:
            reason = "Bağlama göre önerildi"
        features = {
            "relevance": relevance,
            "intent_affinity": affinity,
            "learned": learned,
            "novelty": novelty,
            "contributions": contributions,
            "reason": reason,
            "pinned": is_pinned,
            "observations": n,
            "counts": counts,
            "weights_version": "rank.v1",
            "weights": dict(w),
            "minimum_observations": min_obs,
            "smoothing": smooth,
        }
        scored.append((round(max(0, min(1, score)), 6), c, features))
    scored.sort(key=lambda row: (-row[0], row[1].intent, row[1].label.casefold()))
    return [RankedSuggestion(c, score, i + 1, features) for i, (score, c, features) in enumerate(scored)]
