"""M01/M05 exact-text fidelity evidence; no semantic or inference claims."""
import hashlib
import json
import re

VERSION = "fidelity.v1"
CONSTRAINT = re.compile(
    r"\b(yalnız(?:ca)?|sadece|mutlaka|zorunlu|kesinlikle|hariç|"
    r"kullanma(?:dan)?|kullanılmasın|yapma|olmasın|istemiyorum|"
    r"türkçe|ingilizce|eli5|adım adım|en fazla|en az|"
    r"only|must|never|without|do not|at most|at least)\b", re.I)


class FidelityError(ValueError):
    """A protected field or extractive source contract was violated."""


def units(text):
    return [s.strip() for s in re.split(r"(?<=[.!?;])\s+|\r?\n+", text) if s.strip()]


def detect_constraints(query):
    return list(dict.fromkeys(s for s in units(query) if CONSTRAINT.search(s)))


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def protected_hash(data):
    query, constraints = data.get("current_query"), data.get("constraints")
    if (not isinstance(query, str) or not query.strip() or
            not isinstance(constraints, list) or
            any(not isinstance(c, str) or not c.strip() for c in constraints)):
        raise FidelityError("CONTEXT_PROTECTED_FIELDS_INVALID")
    return sha(json.dumps([query, constraints], ensure_ascii=False, separators=(",", ":")))


def require_protected(data, expected):
    if protected_hash(data) != expected:
        raise FidelityError("CONTEXT_PROTECTED_FIELDS_CHANGED")


def retention(original, retained):
    source, selected = set(units(original)), set(retained)
    count = len(source & selected)
    return {"total_unique_units": len(source), "retained_exact_units": count,
            "recall": count / len(source) if source else None}


def verify_excerpts(source, excerpts):
    # Compression selects whole source units or a prefix of one source unit.
    source_units = units(source)
    if any(not any(s.startswith(excerpt) for s in source_units) for excerpt in units(excerpts)):
        raise FidelityError("CONTEXT_NON_EXTRACTIVE_TEXT")


def assess(rows, data, packed, tokenize):
    """Measure final snapshot against original messages, before persisting it."""
    if len(rows) < 2 or rows[-2]["role"] != "user" or rows[-1]["role"] != "assistant":
        raise FidelityError("CONTEXT_SOURCE_TURN_INVALID")
    query, answer = rows[-2]["content"], rows[-1]["content"]
    expected = detect_constraints(query)
    if data.get("constraints") != expected:
        raise FidelityError("CONTEXT_CONSTRAINTS_CHANGED")
    signature = protected_hash(data)
    verify_excerpts(query, data["current_query"])
    verify_excerpts(answer, data["answer"])
    older = {r["id"]: r for r in rows[:-2]}
    selected_ids = set()
    for excerpt in data["history"]:
        original = older.get(excerpt["id"])
        if (original is None or original["role"] != excerpt["role"] or
                excerpt["id"] in selected_ids):
            raise FidelityError("CONTEXT_HISTORY_SOURCE_INVALID")
        verify_excerpts(original["content"], excerpt["content"])
        selected_ids.add(excerpt["id"])
    # Same tokenizer, compare only current-turn text versus the full JSON package.
    # The package includes metadata/history; negative savings are possible and valid.
    original_tokens = len(tokenize(query, False)) + len(tokenize(answer, False))
    packed_tokens = len(tokenize(packed, False))
    query_retention = retention(query, units(data["current_query"]) + expected)
    return {"version": VERSION, "protected_hash": signature, "summary_hash": sha(packed),
            "constraints_detected": len(expected), "constraints_retained": len(expected),
            "constraint_recall": 1.0 if expected else None,
            "query_units": query_retention,
            "first_query_unit_retained": bool(units(query) and units(query)[0] in
                                              set(units(data["current_query"]) + expected)),
            "answer_units": retention(answer, units(data["answer"])),
            "history_messages_available": len(older), "history_messages_selected": len(selected_ids),
            "original_turn_tokens": original_tokens, "packed_context_tokens": packed_tokens,
            "token_delta": original_tokens - packed_tokens,
            "token_reduction_ratio": 1 - packed_tokens / original_tokens if original_tokens else None,
            "semantic_fidelity_measured": False, "model_compliance_measured": False}


def verify_snapshot(data, packed, audit):
    if not isinstance(audit, dict) or audit.get("version") != VERSION:
        raise FidelityError("CONTEXT_FIDELITY_VERSION_INVALID")
    if audit.get("summary_hash") != sha(packed):
        raise FidelityError("CONTEXT_SUMMARY_HASH_MISMATCH")
    require_protected(data, audit.get("protected_hash"))
