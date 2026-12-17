"""M05: deterministic expansion of a selected candidate only."""
from .contracts import ExpandedPrompt, PipelineError, digest, LABELS
from .context_intelligence import clip_tokens
from .templates import EXPAND, FORMATS


def _clean_injected_terms(injected_terms) -> list[str]:
    clean: list[str] = []
    seen: set[str] = set()
    for term in injected_terms or ():
        item = " ".join(str(term or "").split()).strip()
        if not item:
            continue
        key = item.casefold()
        if key in seen:
            continue
        seen.add(key)
        clean.append(item)
    return clean


def _format_shield(terms: list[str]) -> str:
    if not terms:
        return ""
    return "\nKISITLAR & SADAKAT KALKANI:\n" + "\n".join(f"- {t}" for t in terms)


def expand(candidate, snapshot, model, settings, output_format=None, injected_terms=None):
    # Preserve candidate, intent, output format and guardrails; shrink only context.
    cap = settings.MAX_PROMPT_TOKENS
    fmt = output_format if (isinstance(output_format, str) and output_format.strip()) else FORMATS[candidate.intent]
    base_fixed = EXPAND[1].format(
        label=candidate.label,
        context="",
        intent=LABELS[candidate.intent],
        format=fmt,
    )
    base_fixed_tokens = len(model.tokenize(base_fixed, False))
    if base_fixed_tokens >= cap:
        raise PipelineError("EXPANSION_FIXED_BUDGET_EXCEEDED")

    shield_terms = _clean_injected_terms(injected_terms)
    shield_suffix = _format_shield(shield_terms)
    while shield_terms and len(model.tokenize(base_fixed + shield_suffix, False)) >= cap:
        if len(shield_terms) > 1:
            shield_terms.pop()
            shield_suffix = _format_shield(shield_terms)
        else:
            avail = cap - base_fixed_tokens - len(model.tokenize("\nKISITLAR & SADAKAT KALKANI:\n- ", False)) - 1
            if avail <= 0:
                shield_terms = []
                shield_suffix = ""
            else:
                shield_terms = [clip_tokens(shield_terms[0], model.tokenize, avail).strip()]
                shield_suffix = _format_shield(shield_terms) if shield_terms[0] else ""
                if len(model.tokenize(base_fixed + shield_suffix, False)) >= cap:
                    shield_terms = []
                    shield_suffix = ""

    fixed_tokens = len(model.tokenize(base_fixed + shield_suffix, False))
    excerpt = clip_tokens(snapshot.summary, model.tokenize, max(0, cap - fixed_tokens))
    # Keep excerpt untrusted and remove dangling reserved markers from excerpts.
    while True:
        text = EXPAND[1].format(
            label=candidate.label,
            context=excerpt,
            intent=LABELS[candidate.intent],
            format=fmt,
        ) + shield_suffix
        count = len(model.tokenize(text, False))
        if count <= cap:
            return ExpandedPrompt(text, EXPAND[0], digest(EXPAND[1]), snapshot.input_hash, digest(text), count)
        if excerpt:
            excerpt = excerpt[: len(excerpt) // 2]
        elif shield_terms:
            shield_terms.pop()
            shield_suffix = _format_shield(shield_terms)
        else:
            raise PipelineError("EXPANSION_TOKEN_LIMIT")
