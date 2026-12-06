"""M06: consent-scoped event statistics. No model training, no global profiling."""
from .contracts import BehaviorEvent, PipelineError, INTENTS

EVENTS = ("impression", "click", "like", "dislike")


def event(candidate, kind, epoch):
    if kind not in EVENTS or candidate.intent not in INTENTS:
        raise PipelineError("INVALID_BEHAVIOR_EVENT")
    return BehaviorEvent(candidate.id, kind, candidate.intent, epoch)


def summarize(events):
    result = {}
    for row in events:
        if row["event_type"] not in EVENTS or row["intent"] not in INTENTS:
            continue
        counts = result.setdefault(row["intent"], {"impressions": 0, "clicks": 0, "likes": 0, "dislikes": 0})
        counts[{"impression":"impressions", "click":"clicks", "like":"likes", "dislike":"dislikes"}[row["event_type"]]] += 1
    return result
