"""M05: deterministic expansion of a selected candidate only."""
from .contracts import ExpandedPrompt, PipelineError, digest, LABELS
from .context_intelligence import fit_expansion_context, fits_prompt
from .templates import EXPAND, FORMATS, ANSWER


def expand(candidate, snapshot, model, settings):
    cap = settings.MAX_PROMPT_TOKENS
    def render(excerpt):
        return EXPAND[1].format(label=candidate.label, context=excerpt,
            intent=LABELS[candidate.intent], format=FORMATS[candidate.intent])
    def fits(excerpt):
        text=render(excerpt)
        return (len(model.tokenize(text,False)) <= cap and
                fits_prompt(model,settings,ANSWER[1],text,"expanded_prompt"))
    if not fits(""):
        raise PipelineError("EXPANSION_FIXED_BUDGET_EXCEEDED")
    excerpt=fit_expansion_context(snapshot,fits)
    text=render(excerpt)
    return ExpandedPrompt(text, EXPAND[0], digest(EXPAND[1]), snapshot.input_hash,
                          digest(text),len(model.tokenize(text,False)))
