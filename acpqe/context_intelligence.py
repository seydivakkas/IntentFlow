"""M01: bounded context snapshots, scoped to the current conversation."""
from .contracts import ContextSnapshot, PipelineError, digest, json_text


def clip_tokens(text, tokenize, cap):
    if cap <= 0:
        return ""
    if len(tokenize(text, False)) <= cap:
        return text
    # Bounded prefix, Unicode safe; verify actual tokenizer output after slicing.
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if len(tokenize(text[:mid], False)) <= cap:
            lo = mid
        else:
            hi = mid - 1
    value = text[:lo]
    while value and len(tokenize(value, False)) > cap:
        value = value[:-1]
    return value


def build_context(rows, model, settings, behavior=None):
    if len(rows) < 2 or rows[-2]["role"] != "user" or rows[-1]["role"] != "assistant":
        raise PipelineError("CONTEXT_TURN_REQUIRED")
    cap = min(settings.MAX_CONTEXT_TOKENS // 2, 1200)
    query, answer = rows[-2]["content"], rows[-1]["content"]
    current = clip_tokens(query, model.tokenize, cap // 3)
    reply = clip_tokens(answer, model.tokenize, cap // 3)
    older = []
    for row in reversed(rows[:-2]):
        entry = {"role": row["role"], "content": clip_tokens(row["content"], model.tokenize, 100),
                 "id": row["id"]}
        if len(model.tokenize(json_text(older + [entry]), False)) > cap // 4:
            break
        older.insert(0, entry)
    stats = behavior or {}
    def pack():
        return json_text({"current_query": current, "answer": reply, "history": older, "behavior_summary": stats})
    summary = pack()
    while len(model.tokenize(summary, False)) > cap and older:
        older.pop(0)
        summary = pack()
    if len(model.tokenize(summary, False)) > cap and stats:
        stats = {}
        summary = pack()
    while len(model.tokenize(summary, False)) > cap and reply:
        reply = reply[:len(reply)//2]
        summary = pack()
    if len(model.tokenize(summary, False)) > cap:
        raise PipelineError("CONTEXT_BUDGET_EXCEEDED")
    ids = tuple([r["id"] for r in older] + [rows[-2]["id"], rows[-1]["id"]])
    return ContextSnapshot(ids, current, reply, tuple(older), summary,
        len(model.tokenize(summary, False)), current != query or reply != answer or len(older) != len(rows)-2,
        digest(json_text({"ids": ids, "summary": summary})))
