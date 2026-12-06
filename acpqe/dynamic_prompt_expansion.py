"""M05: deterministic expansion of a selected candidate only."""
from .contracts import ExpandedPrompt, PipelineError, digest, LABELS
from .context_intelligence import clip_tokens
from .templates import EXPAND, FORMATS


def expand(candidate, snapshot, model, settings, output_format=None):
    # Preserve candidate, intent, output format and guardrails; shrink only context.
    cap = settings.MAX_PROMPT_TOKENS
    fmt = output_format if (isinstance(output_format, str) and output_format.strip()) else FORMATS[candidate.intent]
    fixed = EXPAND[1].format(label=candidate.label, context="", intent=LABELS[candidate.intent],
                             format=fmt)
    fixed_tokens = len(model.tokenize(fixed, False))
    if fixed_tokens >= cap:
        raise PipelineError("EXPANSION_FIXED_BUDGET_EXCEEDED")
    excerpt = clip_tokens(snapshot.summary, model.tokenize, cap-fixed_tokens)
    # Keep excerpt untrusted and remove dangling reserved markers from excerpts.
    while True:
        text = EXPAND[1].format(label=candidate.label, context=excerpt,
            intent=LABELS[candidate.intent], format=fmt)
        count = len(model.tokenize(text, False))
        if count <= cap:
            return ExpandedPrompt(text, EXPAND[0], digest(EXPAND[1]), snapshot.input_hash, digest(text), count)
        if not excerpt:
            raise PipelineError("EXPANSION_TOKEN_LIMIT")
        excerpt = excerpt[:len(excerpt)//2]
