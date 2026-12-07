"""M01: deterministic extractive context compression; no additional LLM calls."""
import re
from copy import deepcopy
from .contracts import ContextSnapshot, PipelineError, digest, json_text, words, strict_json
from . import templates
from .contracts import INTENTS
from .context_policy import ContextPolicy, STRATEGY_VERSION
from .context_fidelity import (FidelityError, assess, detect_constraints, units,
                               protected_hash, require_protected, verify_snapshot)
from llm.budget import plan_prompt
from llm.config import FoundationError

VERSION = "extractive.v2"
REFERENTIAL = re.compile(r"\b(bu|bunu|bunun|şu|önceki|aynı|devam|it|this|that|previous)\b", re.I)
UNRESOLVED = re.compile(r"\b(ancak|henüz|eksik|belirsiz|sonraki|todo|pending|however|unresolved)\b", re.I)


def clip_tokens(text, tokenize, cap):
    if cap <= 0:
        return ""
    if len(tokenize(text, False)) <= cap:
        return text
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


def safe_json(value):
    # Prevent literal model delimiters in quoted untrusted data.
    return json_text(value).replace("<", "\\u003c")


def fits_prompt(model, settings, system, data, purpose):
    try:
        plan_prompt([{"role":"system","content":system},
                     {"role":"user","content":data}],
                    model.tokenize, settings, purpose)
        return True
    except FoundationError as exc:
        if str(exc) in ("PROMPT_TOKEN_LIMIT", "EXPANDED_PROMPT_TOKEN_LIMIT",
                        "INPUT_CHARACTER_LIMIT"):
            return False
        raise


def analysis_fits(summary, model, settings):
    # Account for actual system instructions, retry, wrapper JSON, chat template,
    # special tokens and reserved output; not just the snapshot token count.
    labels = INTENTS
    if hasattr(templates, "FOLLOW_UP"):
        system = templates.fill_labels(templates.FOLLOW_UP[1], labels)
        retry = templates.FOLLOW_UP_RETRY[1]
        return fits_prompt(model, settings, system+"\n"+retry, summary, "suggestions")
    intent = templates.fill_labels(templates.INTENT[1], labels)
    system = templates.fill_labels(templates.SUGGESTIONS[1], labels)+"\n"+templates.RETRY[1]
    if not fits_prompt(model, settings, intent, summary, "suggestions"):
        return False
    return all(fits_prompt(model, settings, system,
        safe_json({"context":summary,"likely_next_intent":label}), "suggestions")
        for label in labels)


def relevance(text, target):
    return len(words(text) & target)


def build_context(rows, model, settings, behavior=None, policy=None):
    if len(rows) < 2 or rows[-2]["role"] != "user" or rows[-1]["role"] != "assistant":
        raise PipelineError("CONTEXT_TURN_REQUIRED")
    policy = policy or ContextPolicy()
    runtime_cap = min(settings.MAX_CONTEXT_TOKENS // 2, 1200)
    ceiling = min(policy.max_tokens, runtime_cap)
    tokenize = model.tokenize
    query, answer = rows[-2]["content"], rows[-1]["content"]
    query_units = units(query)
    if not query_units:
        raise PipelineError("CONTEXT_QUERY_EMPTY")
    constraints = detect_constraints(query)
    try:
        target_cap = policy.allocate(runtime_cap, len(tokenize(query, False)),
            len(tokenize(answer, False)), len(tokenize(safe_json(constraints), False)),
            bool(REFERENTIAL.search(query)))
    except ValueError as exc:
        raise PipelineError(str(exc)) from None
    cap = target_cap
    # Detectable current user constraints are atomic: no half-negation or silent drop.
    data = {"compression_version":VERSION, "current_query":"",
            "constraints":constraints, "answer":"", "history":[], "behavior_summary":{}}
    def fits(candidate):
        packed = safe_json(candidate)
        return len(tokenize(packed, False)) <= cap and analysis_fits(packed, model, settings)
    if not fits(data):
        # Adaptive target is soft; the user/runtime ceiling is hard.
        cap = ceiling
        if not fits(data):
            raise PipelineError("CONTEXT_CONSTRAINT_BUDGET_EXCEEDED")
    # Preserve the start of the task before filling optional context.
    # Reserve up to a third for the goal, but shrink if the full envelope needs it.
    goal_cap = max(1, cap // 3)
    first = query_units[0]
    # Try the hard ceiling before clipping the first task unit to a smaller target.
    if cap < ceiling and (len(tokenize(first,False)) > goal_cap or not fits({**data, 'current_query':first})):
        cap = ceiling
        goal_cap = max(1, cap // 3)
    while goal_cap:
        goal = clip_tokens(first, tokenize, goal_cap)
        data["current_query"] = goal
        if goal and fits(data):
            break
        goal_cap //= 2
    else:
        raise PipelineError("CONTEXT_GOAL_BUDGET_EXCEEDED")
    # Retain full short user request when it fits within the goal share.
    if len(tokenize(query, False)) <= cap // 2:
        trial = {**data, "current_query":query}
        if fits(trial):
            data = trial
    if data["current_query"] != query:
        # Tail and other task-related sentences have priority over assistant text.
        target = words(first) | words(" ".join(constraints))
        indices = sorted(range(1,len(query_units)), key=lambda i: (
            i != len(query_units)-1, -relevance(query_units[i],target), i))
        selected = {0:data["current_query"]}
        for i in indices[:64]:
            if query_units[i] in constraints:
                continue
            trial_selected = {**selected,i:query_units[i]}
            joined = "\n".join(trial_selected[j] for j in sorted(trial_selected))
            if len(tokenize(joined,False)) > cap // 2:
                continue
            trial = {**data,"current_query":joined}
            if fits(trial):
                selected, data = trial_selected,trial
    target = words(data["current_query"]+" "+" ".join(constraints))
    # History: recent reference resolution first; otherwise topical overlap.
    old = list(enumerate(rows[:-2]))
    referential = bool(REFERENTIAL.search(query))
    old.sort(key=lambda item: (-int(referential and item[0]>=len(rows)-4),
                               -relevance(item[1]["content"],target),-item[0]))
    history = {}
    # Reserve space for a recent referent before the answer excerpts.
    def add_history(item):
        nonlocal data
        i,row = item
        if len(history) >= policy.history_messages:
            return
        if not referential and not relevance(row["content"],target):
            return
        excerpts = units(row["content"])
        if not excerpts:
            return
        excerpt = max(excerpts,key=lambda s:relevance(s,target))
        excerpt = clip_tokens(excerpt,tokenize,min(100,cap//6))
        if not excerpt:
            return
        trial_history={**history,i:{"role":row["role"],"id":row["id"],"content":excerpt}}
        trial={**data,"history":[trial_history[j] for j in sorted(trial_history)]}
        if fits(trial):
            history.update({i:trial_history[i]})
            data=trial
    if referential:
        for item in old[:2]:
            add_history(item)
    if policy.priority == "history":
        for item in old[:12]:
            if item[0] not in history:
                add_history(item)
    answer_units = units(answer)
    order = sorted(range(len(answer_units)),key=lambda i:(
        -relevance(answer_units[i],target),-int(bool(UNRESOLVED.search(answer_units[i]))),
        i not in (0,len(answer_units)-1),i))
    selected_answer = {}
    seen = set()
    for i in order[:64]:
        sentence=answer_units[i]
        normalized=" ".join(sentence.casefold().split())
        if normalized in seen:
            continue
        seen.add(normalized)
        excerpt=clip_tokens(sentence,tokenize,max(1,cap//4))
        trial_selected={**selected_answer,i:excerpt}
        trial={**data,"answer":"\n".join(trial_selected[j] for j in sorted(trial_selected))}
        if excerpt and fits(trial):
            selected_answer,data=trial_selected,trial
    for item in old[:12]:
        if item[0] not in history:
            add_history(item)
    if behavior:
        trial={**data,"behavior_summary":behavior}
        if fits(trial):
            data=trial
    summary=safe_json(data)
    # Keep downstream intent/ranking/filtering aware of protected constraints.
    current=data["current_query"]
    for constraint in constraints:
        if constraint not in current:
            current += "\n"+constraint
    ids=tuple([r["id"] for r in data["history"]]+[rows[-2]["id"],rows[-1]["id"]])
    truncated=(data["current_query"]!=query or data["answer"]!=answer
               or len(data["history"])!=len(rows)-2
               or any(entry["content"]!=rows[i]["content"] for i,entry in history.items())
               or bool(behavior and not data["behavior_summary"]))
    try:
        fidelity = assess(rows, data, summary, tokenize)
        fidelity['allocation'] = {'policy':policy.as_dict(), 'target_tokens':target_cap,
            'effective_cap':cap, 'runtime_ceiling':ceiling, 'version':'allocation.v1',
            'strategy_version':STRATEGY_VERSION if policy.strategy is not None else None}
    except FidelityError as exc:
        raise PipelineError(str(exc)) from None
    return ContextSnapshot(ids,current,data["answer"],tuple(data["history"]),summary,
        len(tokenize(summary,False)),truncated,
        digest(json_text({"ids":ids,"summary":summary,
                          "original_query_hash":digest(query),"original_answer_hash":digest(answer)})),
        fidelity=fidelity)


def fit_expansion_context(snapshot, fits):
    """Shrink optional fields without ever cutting a serialized JSON document."""
    try:
        data=deepcopy(strict_json(snapshot.summary))
        if not isinstance(data,dict) or not isinstance(data.get("current_query"),str):
            raise ValueError("snapshot")
    except (ValueError,TypeError):
        if snapshot.fidelity is not None:
            raise PipelineError("CONTEXT_FIDELITY_SNAPSHOT_INVALID") from None
        # Legacy snapshots must retain the visible source query, not invalid JSON.
        data={"current_query":snapshot.current_query,"answer":snapshot.answer,
              "history":list(snapshot.history),"behavior_summary":{}}
    try:
        if snapshot.fidelity is not None:
            verify_snapshot(data, snapshot.summary, snapshot.fidelity)
        data.setdefault("constraints",detect_constraints(snapshot.current_query))
        expected = protected_hash(data)
    except FidelityError as exc:
        raise PipelineError(str(exc)) from None
    data.setdefault("history",[])
    data.setdefault("answer","")
    data.setdefault("behavior_summary",{})
    while True:
        excerpt=safe_json(data)
        if fits(excerpt):
            try:
                require_protected(data, expected)
            except FidelityError as exc:
                raise PipelineError(str(exc)) from None
            return excerpt
        if data["behavior_summary"]:
            data["behavior_summary"]={}
        elif data["history"]:
            data["history"].pop(0)
        elif data["answer"]:
            pieces=data["answer"].split("\n")
            data["answer"]="\n".join(pieces[:-1]) if len(pieces)>1 else ""
        else:
            raise PipelineError("EXPANSION_PROTECTED_CONTEXT_TOO_LARGE")
