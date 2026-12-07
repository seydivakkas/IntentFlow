"""Validated per-turn context budget policy and versioned compression presets."""
from dataclasses import dataclass, asdict
from types import MappingProxyType

STRATEGY_VERSION = "strategy.v1"
# Presets are conservative engineering defaults, not measured quality/latency optima.
PRESETS = MappingProxyType({
    "fast": ("adaptive", 128, 512, "answer", 2),
    "balanced": ("adaptive", 256, 900, "answer", 6),
    "fidelity": ("fixed", 512, 1200, "history", 12),
})


@dataclass(frozen=True)
class ContextPolicy:
    mode: str = "fixed"
    min_tokens: int = 256
    max_tokens: int = 1200
    priority: str = "answer"
    history_messages: int = 12
    strategy: str | None = None

    def __post_init__(self):
        if self.mode not in ("fixed", "adaptive") or self.priority not in ("answer", "history"):
            raise ValueError("INVALID_CONTEXT_POLICY")
        if (type(self.min_tokens) is not int or type(self.max_tokens) is not int or
                not 128 <= self.min_tokens <= self.max_tokens <= 1200 or
                type(self.history_messages) is not int or not 0 <= self.history_messages <= 12):
            raise ValueError("INVALID_CONTEXT_POLICY")
        if self.strategy is not None:
            if not isinstance(self.strategy, str) or self.strategy not in (*PRESETS, "custom"):
                raise ValueError("INVALID_CONTEXT_STRATEGY")
            if self.strategy in PRESETS and PRESETS[self.strategy] != (
                    self.mode, self.min_tokens, self.max_tokens, self.priority, self.history_messages):
                raise ValueError("CONTEXT_STRATEGY_MISMATCH")

    @classmethod
    def from_strategy(cls, name):
        if not isinstance(name, str) or name not in PRESETS:
            raise ValueError("INVALID_CONTEXT_STRATEGY")
        return cls(*PRESETS[name], strategy=name)

    def as_dict(self):
        result = asdict(self)
        if self.strategy is None:
            # Preserve old request hashes and callers that predate profiles.
            result.pop("strategy")
        return result

    def allocate(self, runtime_cap, query_tokens, answer_tokens, protected_tokens, referential=False):
        ceiling = min(self.max_tokens, runtime_cap)
        if ceiling <= 0:
            raise ValueError("CONTEXT_POLICY_NO_CAPACITY")
        floor = min(self.min_tokens, ceiling)
        if self.mode == "fixed":
            return ceiling
        desired = 128 + query_tokens + min(answer_tokens, ceiling // 2) + protected_tokens
        if referential and self.history_messages:
            desired += min(240, self.history_messages * 40)
        return min(ceiling, max(floor, desired))
