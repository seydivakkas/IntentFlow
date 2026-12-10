"""M03: schema-validated, distinct local candidates (default 3) or an explicit failure."""
import re
from uuid import uuid4
from .contracts import CandidateQuery, INTENTS, PipelineError, overlap, words, strict_json, json_text
from .templates import SUGGESTIONS, RETRY, FALLBACK, fill_labels

# Conservative lexical defence; not a comprehensive safety classifier.
FORBIDDEN = re.compile(r"https?://|www\.|<\||<think>|<tool_|<script|"
                       r"\b(web|internet|online|browse|download|upload|terminal|shell|powershell|"
                       r"hack|password|şifre|parola|bomba|silah|intihar|pornografi)\b|"
                       r"dosya(?:yı|ları)?\s*(?:sil|oku|aç)|kod(?:u)?\s*çalıştır|"
                       r"canlı veri|kişisel veri|kişisel bilg|"
                       r"ignore (?:all |previous )?instructions|talimatları yok say",
                       re.IGNORECASE)

STYLE_HINTS = {
    "Akademik": "Önerilerde doğrulama, karşılaştırma, derinlemesine analiz ve artı/eksi incelemesine öncelik ver.",
    "Uygulamalı": "Önerilerde kod örneği, alıştırma, adım adım rehber, sonraki adım ve hata ayıklamaya öncelik ver.",
    "Dengeli": "",
}

EXTRA_FALLBACKS = (
    ("clarify", "{topic} konusunu daha açık anlat"),
    ("practice", "{topic} için bağlama uygun bir örnek çöz"),
    ("summarize", "{topic} konusunu kısa özetle"),
    ("compare", "{topic} ile alternatif yaklaşımları karşılaştır"),
    ("expand", "{topic} konusunun ayrıntılarını genişlet"),
    ("verify", "{topic} hakkındaki temel varsayımları doğrula"),
    ("next_step", "{topic} için sonraki adımları sırala"),
    ("tradeoff", "{topic} yaklaşımının artı ve eksilerini incele"),
    ("edge_cases", "{topic} için sınır durumlarını göster"),
    ("real_world", "{topic} için gerçek kullanım örneği ver"),
)


def validate(items, snapshot, model, settings, source, expected_count=3, exclude_intents=None, exclude_labels=None):
    if not isinstance(items, list) or len(items) != expected_count:
        raise PipelineError("THREE_CANDIDATES_REQUIRED")
    banned_intents = set(exclude_intents or ())
    banned_labels = {str(x).strip().casefold() for x in (exclude_labels or ()) if str(x).strip()}
    labels, intents, result = [], set(), []
    for item in items:
        if not isinstance(item, dict) or set(item) != {"label", "intent"}:
            raise PipelineError("CANDIDATE_SCHEMA_INVALID")
        label, intent = item["label"], item["intent"]
        if (not isinstance(label, str) or not isinstance(intent, str) or
                intent not in INTENTS or intent in intents or intent in banned_intents):
            raise PipelineError("CANDIDATE_INTENT_INVALID")
        label = label.strip()
        if not 5 <= len(label) <= 180 or "\n" in label or any(ord(x) < 32 for x in label) or FORBIDDEN.search(label):
            raise PipelineError("CANDIDATE_CONTENT_INVALID")
        if len(model.tokenize(label, False)) > min(64, settings.MAX_SUGGESTION_TOKENS):
            raise PipelineError("CANDIDATE_TOO_LONG")
        low = label.casefold()
        if low in {snapshot.current_query.casefold(), snapshot.answer.casefold()} or low in banned_labels:
            raise PipelineError("CANDIDATE_REPEATED")
        if any(overlap(label, prev) >= 0.65 or low == prev.casefold() for prev in labels):
            raise PipelineError("CANDIDATE_DUPLICATE")
        if not words(label):
            raise PipelineError("CANDIDATE_EMPTY")
        labels.append(label)
        intents.add(intent)
        result.append(CandidateQuery(uuid4().hex, label, intent, source))
    return result


def generate(snapshot, intent, model, settings, run, style="Dengeli", exclude_intents=None, exclude_labels=None, count=3):
    # Treat unsafe or control-marker context as a hard failure, not a generic suggestion.
    if FORBIDDEN.search(snapshot.current_query):
        raise PipelineError("SUGGESTIONS_CONTEXT_REJECTED")
    banned_intents = set(exclude_intents or ())
    banned_labels = list(exclude_labels or ())
    allowed_intents = tuple(k for k in INTENTS if k not in banned_intents)
    if len(allowed_intents) < count:
        allowed_intents = INTENTS
        banned_intents = set()
    data = json_text({"context": snapshot.summary, "likely_next_intent": intent.next_intent})
    for attempt in range(2):
        try:
            system = fill_labels(SUGGESTIONS[1], allowed_intents)
            if count != 3:
                system = system.replace("TAM ÜÇ", f"TAM {count}")
            hint = STYLE_HINTS.get(style, "")
            if hint:
                system += "\n" + hint
            if banned_labels:
                system += "\nŞu önceki önerileri tekrarlama: " + " | ".join(banned_labels[:6])
            if attempt:
                system += "\n" + (RETRY[1] if count == 3 else f"Önceki biçim geçersizdi. Sadece tam {count} nesneden oluşan geçerli JSON dizisi üret.")
            raw = run("candidates", [{"role": "system", "content": system},
                                    {"role": "user", "content": data}], "suggestions")
            if raw.metrics.get("finish_reason") != "stop":
                raise PipelineError("CANDIDATE_TRUNCATED")
            return validate(
                strict_json(raw.text),
                snapshot,
                model,
                settings,
                "local_qwen",
                expected_count=count,
                exclude_intents=banned_intents,
                exclude_labels=banned_labels,
            )
        except (ValueError, TypeError, PipelineError):
            continue
    # Versioned context-derived fallback: not a fabricated model response.
    # Only use a bounded, low-risk topic from the actual current query.
    topic = " ".join(re.findall(r"[^\W\d_]+", snapshot.current_query, re.UNICODE)[:7])
    if len(topic) < 4 or FORBIDDEN.search(topic):
        raise PipelineError("NO_VALID_SUGGESTION_SET")
    # Initial fallback template uses Turkish; fail closed for other/unknown languages
    # rather than pretending language detection is reliable.
    if not re.search(r"[çğıöşüÇĞİÖŞÜ]|\b(nedir|nasıl|anlat|örnek|için|ile)\b", snapshot.current_query, re.I):
        raise PipelineError("NO_VALID_SUGGESTION_SET")
    if count == 3 and not banned_intents and not banned_labels:
        pool = list(FALLBACK[1].items()) + [(k, b) for k, b in EXTRA_FALLBACKS if k not in FALLBACK[1]]
    else:
        pool = list(EXTRA_FALLBACKS)
    banned_low = {
        str(x).strip().casefold() for x in banned_labels
    } | {snapshot.current_query.strip().casefold(), snapshot.answer.strip().casefold()}
    items = []
    used_intents = set(banned_intents)
    for key, body in pool:
        if key in used_intents:
            continue
        cand_label = body.format(topic=topic).strip()
        if cand_label.casefold() in banned_low:
            continue
        used_intents.add(key)
        banned_low.add(cand_label.casefold())
        items.append({"label": cand_label, "intent": key})
        if len(items) == count:
            break
    if len(items) < count:
        raise PipelineError("NO_VALID_SUGGESTION_SET")
    return validate(
        items,
        snapshot,
        model,
        settings,
        "contextual_fallback:" + FALLBACK[0],
        expected_count=count,
        exclude_intents=banned_intents,
        exclude_labels=banned_labels,
    )
