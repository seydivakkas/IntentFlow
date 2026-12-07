"""Validated per-turn context budget policy; no model or network dependency."""
from dataclasses import dataclass, asdict


@dataclass(frozen=True)
class ContextPolicy:
    mode: str = "fixed"
    min_tokens: int = 256
    max_tokens: int = 1200
    priority: str = "answer"
    history_messages: int = 12

    def __post_init__(self):
        if self.mode not in ("fixed", "adaptive") or self.priority not in ("answer", "history"):
            raise ValueError("INVALID_CONTEXT_POLICY")
        if (type(self.min_tokens) is not int or type(self.max_tokens) is not int or
                not 128 <= self.min_tokens <= self.max_tokens <= 1200 or
                type(self.history_messages) is not int or not 0 <= self.history_messages <= 12):
            raise ValueError("INVALID_CONTEXT_POLICY")

    def as_dict(self):
        return asdict(self)

    def allocate(self, runtime_cap, query_tokens, answer_tokens, protected_tokens, referential=False):
        ceiling = min(self.max_tokens, runtime_cap)
        if ceiling <= 0:
            raise ValueError("CONTEXT_POLICY_NO_CAPACITY")
        floor = min(self.min_tokens, ceiling)
        if self.mode == "fixed":
            return ceiling
        # Heuristic target, not an estimate of semantic difficulty. Reserve more
        # room for longer requests, detected constraints and referential history.
        desired = 128 + query_tokens + min(answer_tokens, ceiling // 2) + protected_tokens
        if referential and self.history_messages:
            desired += min(240, self.history_messages * 40)
        return min(ceiling, max(floor, desired))
