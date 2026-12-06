"""M04: deterministic local scoring. No candidate creation or mutation."""
from .contracts import RankedSuggestion, PipelineError, overlap

WEIGHTS = {
    "relevance": 0.30,
    "intent_affinity": 0.25,
    "learned": 0.35,
    "novelty": 0.10,
}


def rank(candidates, snapshot, intent, stats):
    if len(candidates) != 3 or len({c.intent for c in candidates}) != 3:
        raise PipelineError("RANK_REQUIRES_THREE_DISTINCT")
    scored = []
    for c in candidates:
        counts = stats.get(c.intent, {})
        impressions, clicks = counts.get("impressions", 0), counts.get("clicks", 0)
        likes, dislikes = counts.get("likes", 0), counts.get("dislikes", 0)
        n = impressions + likes + dislikes
        prior = 0.5
        learned = (clicks + likes + 2) / (n + 4) if n >= 3 else prior
        learned = max(0.0, min(1.0, learned))
        relevance = overlap(c.label, snapshot.current_query + " " + snapshot.answer)
        affinity = intent.confidence if c.intent == intent.next_intent else 0.25
        novelty = 1 - overlap(c.label, snapshot.current_query)
        score = 0.30 * relevance + 0.25 * affinity + 0.35 * learned + 0.10 * novelty
        features = {"relevance": relevance, "intent_affinity": affinity, "learned": learned,
                    "novelty": novelty, "observations": n, "counts": counts,
                    "weights_version": "rank.v1", "weights": dict(WEIGHTS),
                    "minimum_observations": 3}
        scored.append((round(max(0, min(1, score)), 6), c, features))
    scored.sort(key=lambda row: (-row[0], row[1].intent, row[1].label.casefold()))
    return [RankedSuggestion(c, score, i+1, features) for i, (score, c, features) in enumerate(scored)]
