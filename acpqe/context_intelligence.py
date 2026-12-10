"""M01: bounded context snapshots, strategies, adaptive compression, fidelity guard, and 4-lane budget."""
from __future__ import annotations

import re
from .contracts import ContextSnapshot, PipelineError, digest, json_text, overlap

VALID_STRATEGIES = ("sliding_window", "anchor_recent", "semantic_weighted", "hierarchical_tree")
VALID_COMPRESSIONS = ("none", "extractive", "abstractive")
VALID_BUDGET_MODES = ("auto_shift", "manual")

# Regex patterns for Context Fidelity Guard & lossless protection locks
_FENCED_CODE_RE = re.compile(r"```[A-Za-z0-9_+-]*\s*\n?(.*?)```", re.DOTALL)
_INLINE_CODE_RE = re.compile(r"(?<!`)`([^`\n]{2,80})`(?!`)")
_BLOCK_MATH_RE = re.compile(r"\$\$([^$]{1,200}?)\$\$", re.DOTALL)
_INLINE_MATH_RE = re.compile(r"(?<!\$)\$([^$\n]{1,120}?)\$(?!\$)")
_MATH_CONTENT_RE = re.compile(r"[A-Za-z=+\-*/^_\\()<>≤≥≈]")
_COMPLEXITY_RE = re.compile(
    r"(?<![A-Za-z0-9_])("
    r"[OΘΩ]\(\s*[A-Za-z0-9_+\-*/^.,\s|!]{1,36}\s*\)"
    r"|[oω]\(\s*(?=[^()\n]*(?:log|[nmkve1^]))[A-Za-z0-9_+\-*/^.,\s|!]{1,36}\s*\)"
    r")"
)
_MATH_ATOM = r"(?:[A-Za-z][A-Za-z0-9_]*(?:\([^()\n]{1,20}\))?|\d+(?:\.\d+)?|\([^()\n]{1,20}\))"
_EQUATION_RE = re.compile(
    rf"(?<![A-Za-z0-9_$])"
    rf"([A-Za-z][A-Za-z0-9_]*(?:\([^()\n]{{1,16}}\))?\s*(?:=|<=|>=|!=|≈|≤|≥)\s*"
    rf"{_MATH_ATOM}(?:\s*[+\-*/^]\s*{_MATH_ATOM})*)"
    rf"(?=$|[\s,.;:!?])"
)
_EQUATION_SIGNAL_RE = re.compile(r"[+\-*/^]|[A-Za-z]\(|\d")
_CONSTRAINT_PREFIX_RE = re.compile(
    r"\b(?:sadece|yalnızca|yalnizca|en fazla|en az|must|only|without|at most|at least|do not|don't|never|strictly)\b",
    re.IGNORECASE,
)
_CONSTRAINT_KW_RE = re.compile(
    r"\b(?:sadece|yalnızca|yalnizca|en fazla|en az|olmadan|kullanma|kullanmadan|"
    r"türkçe|turkce|json|must|only|without|at most|at least|do not|don't|never|strictly)\b",
    re.IGNORECASE,
)
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?;])\s+|\n+")

# Intent -> (system_fidelity, chat_context, prompt_expansion, response_reserve) percentages summing to 100
_INTENT_BUDGET_PROFILES: dict[str, tuple[float, float, float, float]] = {
    "verify": (18.0, 50.0, 16.0, 16.0),
    "security": (18.0, 50.0, 16.0, 16.0),
    "edge_cases": (16.0, 50.0, 16.0, 18.0),
    "checklist": (16.0, 48.0, 18.0, 18.0),
    "compare": (12.0, 44.0, 20.0, 24.0),
    "tradeoff": (12.0, 44.0, 20.0, 24.0),
    "architecture": (13.0, 43.0, 20.0, 24.0),
    "practice": (12.0, 38.0, 20.0, 30.0),
    "code_example": (12.0, 36.0, 20.0, 32.0),
    "step_by_step": (12.0, 40.0, 20.0, 28.0),
    "test_cases": (14.0, 38.0, 20.0, 28.0),
    "debug": (14.0, 46.0, 15.0, 25.0),
    "troubleshoot": (14.0, 46.0, 15.0, 25.0),
    "refactor": (13.0, 45.0, 16.0, 26.0),
    "optimize": (13.0, 45.0, 16.0, 26.0),
    "summarize": (10.0, 62.0, 14.0, 14.0),
    "transform": (12.0, 56.0, 16.0, 16.0),
    "deep_dive": (12.0, 43.0, 17.0, 28.0),
    "expand": (12.0, 46.0, 18.0, 24.0),
    "clarify": (12.5, 52.5, 17.5, 17.5),
    "next_step": (12.5, 48.5, 18.0, 21.0),
    "alternative": (12.5, 46.5, 19.0, 22.0),
    "real_world": (12.0, 46.0, 18.0, 24.0),
    "analogy": (12.0, 48.0, 18.0, 22.0),
}
_DEFAULT_BUDGET_PROFILE = (12.5, 52.5, 17.5, 17.5)


def _fallback_tokenize(text: str, special: bool = False) -> list[int]:
    raw = str(text or "").encode("utf-8")
    if not raw:
        return []
    return list(range(max(1, (len(raw) + 2) // 3)))


def _resolve_tokenizer(model):
    if model is None or not hasattr(model, "tokenize"):
        return _fallback_tokenize
    if not bool(getattr(model, "is_loaded", True)):
        return _fallback_tokenize

    def _safe_tok(text: str, special: bool = False):
        try:
            return model.tokenize(text, special)
        except Exception:
            return _fallback_tokenize(text, special)

    return _safe_tok


def _count_tokens(text: str, tokenize) -> int:
    if not text:
        return 0
    return len(tokenize(text, False))


def _norm_term(term: str) -> str:
    return " ".join(str(term or "").split()).strip().casefold()


def _cfg_value(cfg, settings, key: str, default):
    if isinstance(cfg, dict) and key in cfg and cfg[key] is not None:
        return cfg[key]
    if cfg is not None and not isinstance(cfg, dict) and hasattr(cfg, key):
        val = getattr(cfg, key)
        if val is not None:
            return val
    if isinstance(settings, dict) and key in settings and settings[key] is not None:
        return settings[key]
    if settings is not None and not isinstance(settings, dict) and hasattr(settings, key):
        val = getattr(settings, key)
        if val is not None:
            return val
    return default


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


def allocate_budget(n_ctx: int, mode: str = "auto_shift", intent: str | None = None, cfg=None) -> dict:
    """Distribute n_ctx across 4 lanes (system_fidelity, chat_context, prompt_expansion, response_reserve)."""
    total = max(256, int(n_ctx))
    clean_mode = mode if mode in VALID_BUDGET_MODES else "auto_shift"
    intent_key = str(intent or "").strip()

    if clean_mode == "manual":
        max_ctx = int(_cfg_value(cfg, None, "MAX_CONTEXT_TOKENS", int(total * 0.75)))
        max_prompt = int(_cfg_value(cfg, None, "MAX_PROMPT_TOKENS", int(total * 0.25)))
        max_resp = int(_cfg_value(cfg, None, "MAX_RESPONSE_TOKENS", int(total * 0.125)))

        resp = max(0, min(total, max_resp))
        rem = max(0, total - resp)
        ctx_eff = max(0, min(rem, max_ctx))
        sys_fid = max(0, rem - ctx_eff)
        prompt_exp = max(0, min(ctx_eff, max_prompt))
        chat_ctx = max(0, ctx_eff - prompt_exp)

        # Guarantee exact sum == total
        diff = total - (sys_fid + chat_ctx + prompt_exp + resp)
        chat_ctx = max(0, chat_ctx + diff)
        segments = {
            "system_fidelity": int(sys_fid),
            "chat_context": int(chat_ctx),
            "prompt_expansion": int(prompt_exp),
            "response_reserve": int(resp),
        }
    else:
        r_sys, r_chat, r_exp, _r_resp = _INTENT_BUDGET_PROFILES.get(intent_key, _DEFAULT_BUDGET_PROFILE)
        sys_fid = int(round(total * r_sys / 100.0))
        chat_ctx = int(round(total * r_chat / 100.0))
        prompt_exp = int(round(total * r_exp / 100.0))
        resp = total - sys_fid - chat_ctx - prompt_exp
        if resp < 0:
            chat_ctx = max(0, chat_ctx + resp)
            resp = total - sys_fid - chat_ctx - prompt_exp
        segments = {
            "system_fidelity": int(sys_fid),
            "chat_context": int(chat_ctx),
            "prompt_expansion": int(prompt_exp),
            "response_reserve": int(resp),
        }

    percentages = {
        k: round(100.0 * v / total, 1)
        for k, v in segments.items()
    }
    return {
        "mode": clean_mode,
        "intent": intent_key,
        "n_ctx": total,
        "segments": segments,
        "percentages": percentages,
    }


def _extract_locked_spans(text: str, *, lock_formulas: bool = True, lock_code: bool = True) -> list[str]:
    spans: list[str] = []
    seen: set[str] = set()

    def _add(val: str):
        clean = " ".join(val.split()).strip()
        key = clean.casefold()
        if clean and key not in seen:
            seen.add(key)
            spans.append(clean)

    masked = text
    if lock_code:
        for m in _FENCED_CODE_RE.finditer(text):
            _add(m.group(0).strip())
        for m in _INLINE_CODE_RE.finditer(text):
            _add(m.group(0).strip())
        masked = _FENCED_CODE_RE.sub(" ", masked)
        masked = _INLINE_CODE_RE.sub(" ", masked)
    if lock_formulas:
        for m in _COMPLEXITY_RE.finditer(text):
            _add(m.group(1))
        for m in _BLOCK_MATH_RE.finditer(text):
            if _MATH_CONTENT_RE.search(m.group(1)):
                _add(m.group(0).strip())
        for m in _INLINE_MATH_RE.finditer(text):
            if _MATH_CONTENT_RE.search(m.group(1)):
                _add(m.group(0).strip())
        eq_source = _BLOCK_MATH_RE.sub(" ", _INLINE_MATH_RE.sub(" ", masked))
        for m in _EQUATION_RE.finditer(eq_source):
            cand = m.group(1).strip().rstrip(".,;:")
            if _EQUATION_SIGNAL_RE.search(cand) and len(cand.split()) <= 8:
                _add(cand)
    return spans


def extract_fidelity_items(rows: list[dict]) -> list[dict]:
    """Extract real formulas, complexity notations, code expressions, and user constraints."""
    items: list[dict] = []
    seen: set[str] = set()

    def _add(term: str, kind: str, msg_id: str):
        clean = " ".join(str(term or "").split()).strip()
        if not clean:
            return
        key = clean.casefold()
        if key in seen:
            return
        seen.add(key)
        items.append({
            "term": clean,
            "kind": kind,
            "source_message_id": msg_id,
        })

    for row in rows:
        content = str(row.get("content") or "")
        msg_id = str(row.get("id") or "")
        role = str(row.get("role") or "user")
        if not content.strip():
            continue

        # 1) Complexity notations (highest specificity)
        for m in _COMPLEXITY_RE.finditer(content):
            _add(m.group(1), "complexity", msg_id)

        # 2) Display and inline LaTeX formulas
        for m in _BLOCK_MATH_RE.finditer(content):
            if _MATH_CONTENT_RE.search(m.group(1)):
                _add(m.group(0), "formula", msg_id)
        for m in _INLINE_MATH_RE.finditer(content):
            if _MATH_CONTENT_RE.search(m.group(1)):
                _add(m.group(0), "formula", msg_id)

        # 3) Code blocks & inline code
        for m in _FENCED_CODE_RE.finditer(content):
            body = m.group(1).strip()
            first_line = next((ln.strip() for ln in body.splitlines() if ln.strip()), "")
            if first_line:
                _add(first_line[:64], "code", msg_id)
        for m in _INLINE_CODE_RE.finditer(content):
            inner = m.group(1).strip()
            if inner:
                _add(inner, "code", msg_id)

        # 4) Standalone equations outside code/math delimiters
        stripped = _FENCED_CODE_RE.sub(" ", content)
        stripped = _INLINE_CODE_RE.sub(" ", stripped)
        stripped = _BLOCK_MATH_RE.sub(" ", stripped)
        stripped = _INLINE_MATH_RE.sub(" ", stripped)
        for m in _EQUATION_RE.finditer(stripped):
            cand = m.group(1).strip().rstrip(".,;:")
            if _EQUATION_SIGNAL_RE.search(cand) and len(cand.split()) <= 8:
                _add(cand, "formula", msg_id)

        # 5) Explicit user constraints (verbatim clause slices from original prose)
        if role == "user":
            prose = _FENCED_CODE_RE.sub("\n", content)
            for clause in re.split(r"[.!?;,\n]+", prose):
                m_kw = _CONSTRAINT_KW_RE.search(clause)
                if not m_kw:
                    continue
                if _CONSTRAINT_PREFIX_RE.fullmatch(m_kw.group(0)):
                    start = m_kw.start()
                else:
                    before = clause[: m_kw.start()]
                    # Keep up to 2 preceding words if they don't cross math/code delimiters
                    if "$" in before or "`" in before:
                        start = m_kw.start()
                    else:
                        words_before = list(re.finditer(r"\S+", before))
                        start = words_before[-2].start() if len(words_before) >= 2 else (
                            words_before[0].start() if words_before else m_kw.start()
                        )
                raw_slice = clause[start:].strip()
                if "$" in raw_slice:
                    raw_slice = raw_slice.split("$", 1)[0].strip()
                if "`" in raw_slice:
                    raw_slice = raw_slice.split("`", 1)[0].strip()
                c = " ".join(raw_slice.split()).strip()
                if len(c) >= 4:
                    snippet = c[:72].rstrip()
                    if len(c) > 72 and " " in snippet:
                        snippet = snippet.rsplit(" ", 1)[0]
                    _add(snippet, "constraint", msg_id)

    return items


def evaluate_fidelity(
    rows: list[dict],
    included_texts: list[str],
    injected_terms: list[str] | tuple[str, ...] | None = None,
) -> dict:
    """Score preservation of extracted technical items and constraints in active context."""
    extracted = extract_fidelity_items(rows)
    ctx_norm = _norm_term(" ".join(included_texts or ()))
    injected_norm = {_norm_term(t) for t in (injected_terms or ()) if _norm_term(t)}

    evaluated: list[dict] = []
    preserved = 0
    for item in extracted:
        key = _norm_term(item["term"])
        in_ctx = bool(key and key in ctx_norm)
        is_injected = bool(key and key in injected_norm)
        if in_ctx or is_injected:
            preserved += 1
        evaluated.append({
            "term": item["term"],
            "kind": item["kind"],
            "in_context": in_ctx,
            "injected": is_injected,
            "source_message_id": item["source_message_id"],
        })

    total = len(evaluated)
    dropped = total - preserved
    score_pct = 100.0 if total == 0 else round(100.0 * preserved / total, 1)
    return {
        "score_pct": score_pct,
        "total_items": total,
        "preserved_count": preserved,
        "dropped_count": dropped,
        "items": evaluated,
    }


def _compress_text(
    text: str,
    level: str,
    *,
    lock_formulas: bool = True,
    lock_code: bool = True,
) -> tuple[str, bool]:
    """Apply deterministic extractive or abstractive compression while honoring protection locks."""
    clean = str(text or "").strip()
    if level not in ("extractive", "abstractive") or not clean:
        return clean, False

    locked = _extract_locked_spans(clean, lock_formulas=lock_formulas, lock_code=lock_code)
    sentences = [s.strip() for s in _SENTENCE_SPLIT_RE.split(clean) if s.strip()]

    if level == "extractive":
        if len(sentences) <= 1 and len(clean) <= 60:
            return clean, False
        scored: list[tuple[float, int, str]] = []
        for idx, sent in enumerate(sentences):
            sc = 0.0
            if idx == 0:
                sc += 0.4
            if _COMPLEXITY_RE.search(sent) or _INLINE_MATH_RE.search(sent) or _BLOCK_MATH_RE.search(sent):
                sc += 0.6
            if _INLINE_CODE_RE.search(sent) or "```" in sent:
                sc += 0.5
            if _CONSTRAINT_KW_RE.search(sent):
                sc += 0.45
            if any(ch.isdigit() for ch in sent):
                sc += 0.15
            scored.append((sc, idx, sent))
        keep_n = max(1, min(2, (len(sentences) + 1) // 2)) if len(sentences) > 1 else 1
        picked = sorted(sorted(scored, key=lambda x: (-x[0], x[1]))[:keep_n], key=lambda x: x[1])
        body = " ".join(s for _, _, s in picked)
        if len(sentences) == 1 and len(body) > 60:
            words_list = body.split()
            cut = max(6, len(words_list) // 2)
            body = " ".join(words_list[:cut]).rstrip(",;:") + "..."
        result = f"[Anahtar] {body}"
    else:
        # Abstractive synthesis: compact structured core + locked artifacts
        if len(clean) <= 36 and len(sentences) <= 1:
            return clean, False
        first_sent = sentences[0] if sentences else clean
        words_list = first_sent.split()
        core = " ".join(words_list[:10]).rstrip(",;:.")
        if len(words_list) > 10 or len(sentences) > 1:
            core += "..."
        result = f"[Sentez] {core}"

    # Enforce lossless protection locks
    missing = [span for span in locked if _norm_term(span) not in _norm_term(result)]
    if missing:
        result = f"{result} | {' ; '.join(missing)}"

    return result, (result != clean)


def _message_semantic_weight(content: str, current_query: str, index: int, total: int) -> float:
    ov = overlap(content, current_query) if current_query else 0.0
    richness = 0.0
    if _COMPLEXITY_RE.search(content) or _INLINE_MATH_RE.search(content) or _BLOCK_MATH_RE.search(content):
        richness += 0.22
    if _INLINE_CODE_RE.search(content) or "```" in content:
        richness += 0.15
    if _CONSTRAINT_KW_RE.search(content):
        richness += 0.12
    recency = 0.25 * (index / max(1, total - 1))
    return round(min(0.99, 0.20 + 0.45 * ov + richness + recency), 2)


def _preview_line(text: str, limit: int = 120) -> str:
    single = " ".join(str(text or "").split()).strip()
    if len(single) <= limit:
        return single
    return single[: limit - 1].rstrip() + "…"


def _plan_context(
    rows: list[dict],
    tokenize,
    settings,
    *,
    cfg=None,
    strategy: str = "anchor_recent",
    sliding_window_turns: int = 4,
    compression_level: str = "none",
    compression_threshold_pct: int = 75,
    lock_formulas: bool = True,
    lock_code: bool = True,
    lock_pinned: bool = True,
    pinned_message_ids=None,
    budget_mode: str = "auto_shift",
    intent: str | None = None,
    injected_terms=None,
) -> dict:
    clean_strategy = strategy if strategy in VALID_STRATEGIES else "anchor_recent"
    n_turns = max(1, min(20, int(sliding_window_turns)))
    clean_comp = compression_level if compression_level in VALID_COMPRESSIONS else "none"
    threshold_pct = max(30, min(95, int(compression_threshold_pct)))
    clean_budget_mode = budget_mode if budget_mode in VALID_BUDGET_MODES else "auto_shift"
    pinned_list = list(dict.fromkeys(str(x) for x in (pinned_message_ids or ()) if str(x)))
    pinned_set = set(pinned_list)
    injected_list = list(dict.fromkeys(" ".join(str(t).split()).strip() for t in (injected_terms or ()) if str(t).strip()))

    n_ctx = int(_cfg_value(cfg, settings, "N_CTX", 4096))
    budget = allocate_budget(n_ctx, clean_budget_mode, intent, cfg if cfg is not None else settings)
    chat_lane_cap = max(1, int(budget["segments"]["chat_context"]))

    # Turn indexing (1-based)
    turn_indices: list[int] = []
    cur_turn = 0
    for r in rows:
        if r.get("role") == "user" or cur_turn == 0:
            cur_turn += 1
        turn_indices.append(cur_turn)
    total_turns = turn_indices[-1] if turn_indices else 0

    # Latest turn indices
    if len(rows) >= 2 and rows[-2].get("role") == "user" and rows[-1].get("role") == "assistant":
        latest_indices = {len(rows) - 2, len(rows) - 1}
        current_query = str(rows[-2].get("content") or "")
    elif rows:
        latest_indices = {len(rows) - 1}
        current_query = next(
            (str(r.get("content") or "") for r in reversed(rows) if r.get("role") == "user"),
            str(rows[-1].get("content") or ""),
        )
    else:
        latest_indices = set()
        current_query = ""

    msg_tokens = [_count_tokens(str(r.get("content") or ""), tokenize) for r in rows]
    raw_tokens = sum(msg_tokens)
    fill_pct = round(min(100.0, 100.0 * raw_tokens / chat_lane_cap), 1) if rows else 0.0
    threshold_exceeded = bool(rows) and (fill_pct >= threshold_pct)

    if clean_comp == "none":
        if threshold_exceeded:
            effective_comp = "extractive"
            compression_triggered = True
        else:
            effective_comp = "none"
            compression_triggered = False
    else:
        effective_comp = clean_comp
        compression_triggered = bool(rows)

    n_rows = len(rows)
    included = [False] * n_rows
    compressed = [False] * n_rows
    weights = [0.0] * n_rows
    reasons = [""] * n_rows
    folded_node_entries: list[dict] = []
    preview_summary_lines: list[str] = []
    older_entries: list[dict] = []

    if clean_strategy == "sliding_window":
        min_turn = max(1, total_turns - n_turns + 1)
        for i, row in enumerate(rows):
            if i in latest_indices:
                included[i], weights[i], reasons[i] = True, 1.0, "Güncel tur"
            elif row["id"] in pinned_set:
                included[i], weights[i], reasons[i] = True, 1.0, "Sabitli (Çıpa)"
            elif turn_indices[i] >= min_turn:
                included[i] = True
                rec = (turn_indices[i] - min_turn + 1) / max(1, n_turns)
                weights[i] = round(0.55 + 0.35 * rec, 2)
                reasons[i] = f"Kayan pencere (son {n_turns} tur)"
            else:
                included[i] = False
                weights[i] = round(max(0.05, 0.35 * (turn_indices[i] / max(1, total_turns))), 2)
                reasons[i] = "Pencere dışı (Sliding Window)"

    elif clean_strategy == "anchor_recent":
        min_turn = max(1, total_turns - n_turns + 1)
        first_user_idx = next((idx for idx, r in enumerate(rows) if r.get("role") == "user"), 0 if rows else -1)
        for i, row in enumerate(rows):
            if i in latest_indices:
                included[i], weights[i], reasons[i] = True, 1.0, "Güncel tur"
            elif row["id"] in pinned_set:
                included[i], weights[i], reasons[i] = True, 1.0, "Sabitli (Çıpa)"
            elif i == first_user_idx:
                included[i], weights[i], reasons[i] = True, 0.95, "Çıpa (ilk soru)"
            elif turn_indices[i] >= min_turn:
                included[i] = True
                rec = (turn_indices[i] - min_turn + 1) / max(1, n_turns)
                weights[i] = round(0.55 + 0.35 * rec, 2)
                reasons[i] = "Yakın pencere"
            else:
                included[i] = False
                weights[i] = round(max(0.08, 0.35 * (turn_indices[i] / max(1, total_turns))), 2)
                reasons[i] = "Orta geçmiş elendi"

    elif clean_strategy == "semantic_weighted":
        sem_scores = [
            _message_semantic_weight(str(r.get("content") or ""), current_query, i, n_rows)
            for i, r in enumerate(rows)
        ]
        candidates = [
            i for i in range(n_rows)
            if i not in latest_indices and rows[i]["id"] not in pinned_set
        ]
        older_quota = max(1, (n_turns - 1) * 2) if n_turns > 1 else 1
        ranked_cand = sorted(candidates, key=lambda idx: (sem_scores[idx], idx), reverse=True)
        chosen = set(ranked_cand[:older_quota])
        for i, row in enumerate(rows):
            if i in latest_indices:
                included[i], weights[i], reasons[i] = True, 1.0, "Güncel tur"
            elif row["id"] in pinned_set:
                included[i], weights[i], reasons[i] = True, 1.0, "Sabitli (Çıpa)"
            elif i in chosen:
                included[i], weights[i], reasons[i] = True, sem_scores[i], "Yüksek anlamsal ağırlık"
            else:
                included[i], weights[i], reasons[i] = False, sem_scores[i], "Düşük anlamsal ağırlık"

    else:
        # hierarchical_tree: fold older turns into summary nodes [Özet Düğümü T1-T2], keep recent turns raw
        raw_turns = max(1, min(2, n_turns))
        raw_cutoff = max(2, total_turns - raw_turns + 1) if total_turns >= 2 else 1

        foldable_turns: list[int] = []
        turn_to_indices: dict[int, list[int]] = {}
        for i, row in enumerate(rows):
            t_idx = turn_indices[i]
            if i in latest_indices:
                included[i], weights[i], reasons[i] = True, 1.0, "Güncel tur"
            elif row["id"] in pinned_set and lock_pinned:
                included[i], weights[i], reasons[i] = True, 1.0, "Sabitli (Çıpa)"
            elif t_idx >= raw_cutoff:
                included[i] = True
                weights[i] = 0.85
                reasons[i] = "Yakın ham tur"
            else:
                included[i] = True
                compressed[i] = True
                weights[i] = round(0.45 + 0.15 * (t_idx / max(1, total_turns)), 2)
                if t_idx not in turn_to_indices:
                    turn_to_indices[t_idx] = []
                    foldable_turns.append(t_idx)
                turn_to_indices[t_idx].append(i)

        # Group foldable turns in pairs (T1-T2, T3-T4, ...)
        fold_level = effective_comp if effective_comp != "none" else "extractive"
        for pos in range(0, len(foldable_turns), 2):
            group_turns = foldable_turns[pos : pos + 2]
            t_start, t_end = group_turns[0], group_turns[-1]
            span_label = f"T{t_start}-T{t_end}" if t_end > t_start else f"T{t_start}"
            group_indices = [idx for t in group_turns for idx in turn_to_indices[t]]
            combined_parts: list[str] = []
            node_ids: list[str] = []
            for idx in group_indices:
                reasons[idx] = f"Özet düğümü ({span_label})"
                node_ids.append(rows[idx]["id"])
                c_text, _ = _compress_text(
                    str(rows[idx].get("content") or ""),
                    fold_level,
                    lock_formulas=lock_formulas,
                    lock_code=lock_code,
                )
                # Strip inner prefix for cleaner tree node
                c_clean = re.sub(r"^\[(Anahtar|Sentez)\]\s*", "", c_text)
                combined_parts.append(f"{rows[idx].get('role', 'user')}: {c_clean}")
            node_text = f"[Özet Düğümü {span_label}] " + " | ".join(combined_parts)
            folded_node_entries.append({
                "role": "summary",
                "content": node_text,
                "id": node_ids[-1],
                "source_ids": node_ids,
            })
            preview_summary_lines.append(node_text)

    # Assemble older_entries for non-folded included older messages (plus folded nodes in hierarchical_tree)
    folded_index_set = {
        i for i in range(n_rows)
        if clean_strategy == "hierarchical_tree" and compressed[i]
    }
    older_entries.extend(folded_node_entries)

    for i, row in enumerate(rows):
        if i in latest_indices or not included[i] or i in folded_index_set:
            continue
        content = str(row.get("content") or "")
        is_pinned_exempt = (row["id"] in pinned_set) and lock_pinned
        if effective_comp != "none" and not is_pinned_exempt:
            new_content, did_compress = _compress_text(
                content,
                effective_comp,
                lock_formulas=lock_formulas,
                lock_code=lock_code,
            )
            if did_compress:
                compressed[i] = True
                tag = "Anahtar çıkarım" if effective_comp == "extractive" else "Sentez"
                reasons[i] = f"{reasons[i]} ({tag})"
                preview_summary_lines.append(f"[T{turn_indices[i]} · {row.get('role', 'user')}] {_preview_line(new_content, 160)}")
                content = new_content
        older_entries.append({
            "role": row["role"],
            "content": content,
            "id": row["id"],
        })

    # Collect included texts for fidelity evaluation
    included_texts: list[str] = [entry["content"] for entry in older_entries]
    for i in sorted(latest_indices):
        included_texts.append(str(rows[i].get("content") or ""))

    fidelity = evaluate_fidelity(rows, included_texts, injected_terms=injected_list)

    audit_rows: list[dict] = []
    for i, row in enumerate(rows):
        audit_rows.append({
            "message_id": row["id"],
            "turn_index": turn_indices[i],
            "role": row["role"],
            "preview": _preview_line(row.get("content", ""), 120),
            "tokens": msg_tokens[i],
            "pinned": row["id"] in pinned_set,
            "included": included[i],
            "compressed": compressed[i],
            "weight": weights[i],
            "reason": reasons[i],
        })

    return {
        "strategy": clean_strategy,
        "sliding_window_turns": n_turns,
        "compression_level": clean_comp,
        "effective_compression": effective_comp,
        "compression_triggered": compression_triggered,
        "fill_pct": fill_pct,
        "compression_threshold_pct": threshold_pct,
        "locks": {
            "formulas": bool(lock_formulas),
            "code": bool(lock_code),
            "pinned": bool(lock_pinned),
        },
        "pinned_message_ids": pinned_list,
        "injected_terms": injected_list,
        "audit_rows": audit_rows,
        "fidelity": fidelity,
        "budget": budget,
        "preview_summary_lines": preview_summary_lines,
        "older_entries": older_entries,
        "any_excluded_or_compressed": any((not inc) or comp for inc, comp in zip(included, compressed)),
    }


def analyze_context(
    rows: list[dict],
    model,
    settings,
    *,
    conversation_id: str = "",
    cfg: dict | None = None,
    intent: str | None = None,
    pinned_message_ids=None,
    injected_terms=None,
) -> dict:
    """Live context engineering analysis for UI panels and API inspection."""
    tokenize = _resolve_tokenizer(model)
    plan = _plan_context(
        rows,
        tokenize,
        settings,
        cfg=cfg,
        strategy=str(_cfg_value(cfg, settings, "context_strategy", "anchor_recent")),
        sliding_window_turns=int(_cfg_value(cfg, settings, "sliding_window_turns", 4)),
        compression_level=str(_cfg_value(cfg, settings, "compression_level", "none")),
        compression_threshold_pct=int(_cfg_value(cfg, settings, "compression_threshold_pct", 75)),
        lock_formulas=bool(_cfg_value(cfg, settings, "lock_formulas", True)),
        lock_code=bool(_cfg_value(cfg, settings, "lock_code", True)),
        lock_pinned=bool(_cfg_value(cfg, settings, "lock_pinned", True)),
        pinned_message_ids=pinned_message_ids,
        budget_mode=str(_cfg_value(cfg, settings, "budget_mode", "auto_shift")),
        intent=intent,
        injected_terms=injected_terms,
    )
    return {
        "schema_version": 1,
        "conversation_id": conversation_id,
        "strategy": plan["strategy"],
        "sliding_window_turns": plan["sliding_window_turns"],
        "compression_level": plan["compression_level"],
        "compression_triggered": plan["compression_triggered"],
        "fill_pct": plan["fill_pct"],
        "compression_threshold_pct": plan["compression_threshold_pct"],
        "locks": plan["locks"],
        "pinned_message_ids": plan["pinned_message_ids"],
        "injected_terms": plan["injected_terms"],
        "audit_rows": plan["audit_rows"],
        "fidelity": plan["fidelity"],
        "budget": plan["budget"],
        "preview_summary_lines": plan["preview_summary_lines"],
    }


def build_context(rows, model, settings, behavior=None, **options):
    if len(rows) < 2 or rows[-2]["role"] != "user" or rows[-1]["role"] != "assistant":
        raise PipelineError("CONTEXT_TURN_REQUIRED")

    tokenize = model.tokenize
    strategy = options.get("strategy", _cfg_value(None, settings, "context_strategy", "anchor_recent"))
    sliding_window_turns = options.get("sliding_window_turns", _cfg_value(None, settings, "sliding_window_turns", 4))
    compression_level = options.get("compression_level", _cfg_value(None, settings, "compression_level", "none"))
    compression_threshold_pct = options.get(
        "compression_threshold_pct", _cfg_value(None, settings, "compression_threshold_pct", 75)
    )
    lock_formulas = options.get("lock_formulas", _cfg_value(None, settings, "lock_formulas", True))
    lock_code = options.get("lock_code", _cfg_value(None, settings, "lock_code", True))
    lock_pinned = options.get("lock_pinned", _cfg_value(None, settings, "lock_pinned", True))
    pinned_message_ids = options.get("pinned_message_ids")
    budget_mode = options.get("budget_mode", _cfg_value(None, settings, "budget_mode", "auto_shift"))
    intent = options.get("intent")

    plan = _plan_context(
        rows,
        tokenize,
        settings,
        strategy=str(strategy),
        sliding_window_turns=int(sliding_window_turns),
        compression_level=str(compression_level),
        compression_threshold_pct=int(compression_threshold_pct),
        lock_formulas=bool(lock_formulas),
        lock_code=bool(lock_code),
        lock_pinned=bool(lock_pinned),
        pinned_message_ids=pinned_message_ids,
        budget_mode=str(budget_mode),
        intent=intent,
    )

    cap = min(settings.MAX_CONTEXT_TOKENS // 2, 1200)
    query, answer = rows[-2]["content"], rows[-1]["content"]
    current = clip_tokens(query, tokenize, cap // 3)
    reply = clip_tokens(answer, tokenize, cap // 3)

    pinned_set = set(plan["pinned_message_ids"])
    anchor_id = rows[0]["id"] if (plan["strategy"] == "anchor_recent" and rows) else None
    older = []
    # Respect strategy-selected older entries within the history token slice
    history_budget = max(cap // 4, cap - _count_tokens(current, tokenize) - _count_tokens(reply, tokenize) - 64)
    history_budget = min(history_budget, cap // 2)
    for item in plan["older_entries"]:
        item_cap = 160 if (item["id"] in pinned_set or item.get("role") == "summary") else 100
        entry = {
            "role": item["role"],
            "content": clip_tokens(item["content"], tokenize, item_cap),
            "id": item["id"],
        }
        if "source_ids" in item:
            entry["source_ids"] = list(item["source_ids"])
        while older and len(tokenize(json_text(older + [entry]), False)) > history_budget:
            evict_idx = next(
                (
                    idx
                    for idx, e in enumerate(older)
                    if not (lock_pinned and e["id"] in pinned_set) and e["id"] != anchor_id
                ),
                None,
            )
            if evict_idx is None:
                break
            older.pop(evict_idx)
        if len(tokenize(json_text(older + [entry]), False)) <= history_budget:
            older.append(entry)

    stats = behavior or {}

    def pack():
        packed_history = [
            {"role": e["role"], "content": e["content"], "id": e["id"]}
            for e in older
        ]
        return json_text({"current_query": current, "answer": reply, "history": packed_history, "behavior_summary": stats})

    summary = pack()
    while len(tokenize(summary, False)) > cap and older:
        # Prefer evicting non-pinned entries first
        evict_idx = next(
            (idx for idx, e in enumerate(older) if not (lock_pinned and e["id"] in pinned_set)),
            0,
        )
        older.pop(evict_idx)
        summary = pack()
    if len(tokenize(summary, False)) > cap and stats:
        stats = {}
        summary = pack()
    while len(tokenize(summary, False)) > cap and reply:
        reply = reply[: len(reply) // 2]
        summary = pack()
    if len(tokenize(summary, False)) > cap:
        raise PipelineError("CONTEXT_BUDGET_EXCEEDED")

    id_list: list[str] = []
    for entry in older:
        for sid in entry.get("source_ids") or [entry["id"]]:
            if sid not in id_list:
                id_list.append(sid)
    id_list.extend([rows[-2]["id"], rows[-1]["id"]])
    ids = tuple(id_list)
    clean_older = tuple({"role": e["role"], "content": e["content"], "id": e["id"]} for e in older)
    truncated = (
        current != query
        or reply != answer
        or len(id_list) != len(rows)
        or plan["any_excluded_or_compressed"]
    )
    return ContextSnapshot(
        ids,
        current,
        reply,
        clean_older,
        summary,
        len(tokenize(summary, False)),
        truncated,
        digest(json_text({"ids": ids, "summary": summary})),
    )
