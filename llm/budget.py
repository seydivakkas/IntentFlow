"""Text-only Qwen ChatML subset; tokenizer is the loaded model's tokenizer."""
from dataclasses import dataclass
from .config import FoundationError

# Official Qwen3.5-4B chat_template.jinja text-only path, non-thinking.
STOP = ["<|im_end|>", "<|endoftext|>"]
_RESERVED = ("<|", "<think>", "</think>", "<tool_call>", "</tool_call>",
             "<tool_response>", "</tool_response>", "<function=", "</function>", "<parameter=", "</parameter>")


@dataclass(frozen=True)
class PromptPlan:
    tokens: tuple[int, ...]
    dropped_turns: int


def clean_messages(messages, max_chars):
    if not isinstance(messages, (list, tuple)) or not messages:
        raise FoundationError("EMPTY_MESSAGES")
    result = []
    total = 0
    for i, m in enumerate(messages):
        if not isinstance(m, dict) or set(m) != {"role", "content"}:
            raise FoundationError("INVALID_MESSAGE")
        role, content = m["role"], m["content"]
        expected = "user" if (len(result) - (1 if result and result[0]["role"] == "system" else 0)) % 2 == 0 else "assistant"
        if role == "system" and i == 0:
            pass
        elif role != expected:
            raise FoundationError("INVALID_ROLE_ORDER")
        if not isinstance(content, str) or not content.strip() or any(x in content for x in _RESERVED) or "\x00" in content:
            raise FoundationError("INVALID_MESSAGE_CONTENT")
        total += len(content)
        if total > max_chars:
            raise FoundationError("INPUT_CHARACTER_LIMIT")
        result.append({"role": role, "content": content.strip()})
    if result[-1]["role"] != "user":
        raise FoundationError("LAST_MESSAGE_MUST_BE_USER")
    return result


def render(messages):
    return "".join("<|im_start|>" + m["role"] + "\n" + m["content"] + "<|im_end|>\n" for m in messages) + "<|im_start|>assistant\n<think>\n\n</think>\n\n"


def plan_prompt(messages, tokenize, settings, purpose="answer"):
    if purpose not in ("answer", "suggestions", "expanded_prompt"):
        raise FoundationError("INVALID_GENERATION_PURPOSE")
    rows = clean_messages(messages, settings.MAX_INPUT_CHARS)
    output_limit = settings.MAX_SUGGESTION_TOKENS if purpose == "suggestions" else settings.MAX_RESPONSE_TOKENS
    input_limit = min(settings.MAX_CONTEXT_TOKENS, settings.N_CTX - output_limit)
    if purpose == "expanded_prompt":
        # The selected user prompt has its own independent token budget.
        if len(tokenize(rows[-1]["content"], False)) > settings.MAX_PROMPT_TOKENS:
            raise FoundationError("EXPANDED_PROMPT_TOKEN_LIMIT")
    first = 1 if rows[0]["role"] == "system" else 0
    dropped = 0
    while True:
        ids = tuple(tokenize(render(rows), True))
        if ids and len(ids) <= input_limit:
            return PromptPlan(ids, dropped), output_limit
        if len(rows) - first <= 1:
            raise FoundationError("PROMPT_TOKEN_LIMIT")
        # Keep system message and current user message intact; drop full oldest pairs.
        del rows[first:first + 2]
        dropped += 1
