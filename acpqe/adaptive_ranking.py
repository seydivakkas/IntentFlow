"""M04: deterministic local scoring. No candidate creation or mutation."""
from .contracts import RankedSuggestion, PipelineError, overlap

WEIGHTS = {
    "relevance": 0.30,
    "intent_affinity": 0.25,
    "learned": 0.35,
    "novelty": 0.10,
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


def rank(candidates, snapshot, intent, stats, weights=None, min_observations=3, smoothing=4):
    if len(candidates) != 3 or len({c.intent for c in candidates}) != 3:
        raise PipelineError("RANK_REQUIRES_THREE_DISTINCT")
    w = normalize_weights(weights)
    min_obs = max(1, int(min_observations))
    smooth = max(1, int(smoothing))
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
        score = (
            w["relevance"] * relevance
            + w["intent_affinity"] * affinity
            + w["learned"] * learned
            + w["novelty"] * novelty
        )
        features = {
            "relevance": relevance,
            "intent_affinity": affinity,
            "learned": learned,
            "novelty": novelty,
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
