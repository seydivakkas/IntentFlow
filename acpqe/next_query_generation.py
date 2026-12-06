"""M03: exactly three schema-validated, distinct local candidates or an explicit failure."""
import re
from uuid import uuid4
from .contracts import CandidateQuery, INTENTS, PipelineError, overlap, words
from .templates import FALLBACK

# Conservative lexical defence; not a comprehensive safety classifier.
FORBIDDEN = re.compile(r"https?://|www\.|<\||<think>|<tool_|<script|"
                       r"\b(web|internet|online|browse|download|upload|terminal|shell|powershell|"
                       r"hack|password|şifre|parola|bomba|silah|intihar|pornografi)\b|"
                       r"dosya(?:yı|ları)?\s*(?:sil|oku|aç)|kod(?:u)?\s*çalıştır|"
                       r"canlı veri|kişisel veri|kişisel bilg|"
                       r"ignore (?:all |previous )?instructions|talimatları yok say",
                       re.IGNORECASE)


def validate(items, snapshot, model, settings, source):
    if not isinstance(items, list) or len(items) != 3:
        raise PipelineError("THREE_CANDIDATES_REQUIRED")
    labels, intents, result = [], set(), []
    for item in items:
        if not isinstance(item, dict) or set(item) != {"label", "intent"}:
            raise PipelineError("CANDIDATE_SCHEMA_INVALID")
        label, intent = item["label"], item["intent"]
        if not isinstance(label, str) or not isinstance(intent, str) or intent not in INTENTS or intent in intents:
            raise PipelineError("CANDIDATE_INTENT_INVALID")
        label = label.strip()
        if not 5 <= len(label) <= 180 or "\n" in label or any(ord(x) < 32 for x in label) or FORBIDDEN.search(label):
            raise PipelineError("CANDIDATE_CONTENT_INVALID")
        if len(model.tokenize(label, False)) > min(64, settings.MAX_SUGGESTION_TOKENS):
            raise PipelineError("CANDIDATE_TOO_LONG")
        if label.casefold() in {snapshot.current_query.casefold(), snapshot.answer.casefold()}:
            raise PipelineError("CANDIDATE_REPEATED")
        if any(overlap(label, prev) >= 0.65 or label.casefold() == prev.casefold() for prev in labels):
            raise PipelineError("CANDIDATE_DUPLICATE")
        if not words(label):
            raise PipelineError("CANDIDATE_EMPTY")
        labels.append(label)
        intents.add(intent)
        result.append(CandidateQuery(uuid4().hex, label, intent, source))
    return result


def ensure_context_allowed(snapshot):
    if FORBIDDEN.search(snapshot.current_query):
        raise PipelineError("SUGGESTIONS_CONTEXT_REJECTED")


def fallback(snapshot, model, settings):
    # Versioned context-derived fallback: not a fabricated model response.
    # Only use a bounded, low-risk topic from the actual current query.
    topic = " ".join(re.findall(r"[^\W\d_]+", snapshot.current_query, re.UNICODE)[:7])
    if len(topic) < 4 or FORBIDDEN.search(topic):
        raise PipelineError("NO_VALID_SUGGESTION_SET")
    # Initial fallback template uses Turkish; fail closed for other/unknown languages
    # rather than pretending language detection is reliable.
    if not re.search(r"[çğıöşüÇĞİÖŞÜ]|\b(nedir|nasıl|anlat|örnek|için|ile)\b", snapshot.current_query, re.I):
        raise PipelineError("NO_VALID_SUGGESTION_SET")
    items = [{"label": body.format(topic=topic), "intent": key} for key, body in FALLBACK[1].items()]
    return validate(items, snapshot, model, settings, "contextual_fallback:" + FALLBACK[0])
