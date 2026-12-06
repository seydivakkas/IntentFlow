import json
import re
from collections import defaultdict
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Optional, Sequence, Union


_INTENT_KEYWORDS = {
    "explain": {"explain", "meaning", "define", "describe", "understand", "why", "how"},
    "create": {"write", "create", "draft", "design", "generate", "compose", "build", "make"},
    "solve": {"fix", "solve", "debug", "troubleshoot", "repair", "error", "issue"},
    "compare": {"compare", "versus", "vs", "difference", "better", "contrast"},
    "summarize": {"summarize", "summary", "brief", "outline", "key", "points"},
    "plan": {"plan", "steps", "schedule", "organize", "prepare", "roadmap"},
}
_FOLLOW_UPS = {
    "explain": (
        "Can you explain {topic} with a simple example?",
        "What are the key concepts behind {topic}?",
        "What should I learn next about {topic}?",
    ),
    "create": (
        "Can you provide an alternative version of {topic}?",
        "What details would make {topic} more effective?",
        "Can you adapt {topic} for a different audience?",
    ),
    "solve": (
        "What are the common causes of {topic}?",
        "Can you walk through the solution to {topic} step by step?",
        "How can I verify that {topic} is fixed?",
    ),
    "compare": (
        "Which criteria matter most when comparing {topic}?",
        "What are the main trade-offs in {topic}?",
        "Which option is best for a beginner in {topic}?",
    ),
    "summarize": (
        "What are the most important takeaways from {topic}?",
        "Can you make the summary of {topic} even shorter?",
        "What questions remain after {topic}?",
    ),
    "plan": (
        "What should I do first for {topic}?",
        "What resources or time will {topic} require?",
        "How can I track progress on {topic}?",
    ),
    "general": (
        "Can you give me a practical example of {topic}?",
        "What are the most important details about {topic}?",
        "What would be a useful next step for {topic}?",
    ),
}
_STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "can", "could", "do", "for",
    "from", "i", "in", "is", "it", "me", "of", "on", "or", "please",
    "that", "the", "this", "to", "what", "when", "where", "which", "who",
    "with", "would", "you",
}
_TOKEN_RE = re.compile(r"[a-z0-9]+")


@dataclass(frozen=True)
class Analysis:
    intent: str
    confidence: float
    follow_up_queries: tuple
    expanded_prompt: str

    def to_dict(self):
        result = asdict(self)
        result["follow_up_queries"] = list(self.follow_up_queries)
        return result


class IntentFlow:
    """Offline intent prediction and adaptive query expansion."""

    def __init__(self, storage_path: Optional[Union[str, Path]] = None):
        self.storage_path = Path(storage_path).expanduser() if storage_path else None
        self._feedback = self._load_feedback()

    def analyze(
        self,
        query: str,
        context: Optional[Union[str, Sequence[str]]] = None,
        max_suggestions: int = 3,
    ) -> Analysis:
        if not isinstance(query, str) or not query.strip():
            raise ValueError("query must be a non-empty string")
        if not isinstance(max_suggestions, int) or max_suggestions < 0:
            raise ValueError("max_suggestions must be a non-negative integer")

        query = query.strip()
        context_items = self._context_items(context)
        intent, confidence = self._predict_intent(query, context_items)
        follow_ups = self._rank_follow_ups(
            query, context_items, intent, max_suggestions
        )
        prompt_lines = [
            "You are a helpful assistant.",
            "The user's likely intent is to " + intent + ".",
            "User request: " + query,
        ]
        if context_items:
            prompt_lines.append("Relevant context:")
            prompt_lines.extend("- " + item for item in context_items)
        prompt_lines.append("Respond directly and use the relevant context.")
        if follow_ups:
            prompt_lines.append("Useful follow-up questions:")
            prompt_lines.extend("- " + item for item in follow_ups)
        return Analysis(intent, confidence, tuple(follow_ups), "\n".join(prompt_lines))

    def learn(
        self,
        query: str,
        intent: Optional[str] = None,
        accepted_suggestions: Optional[Sequence[str]] = None,
        rejected_suggestions: Optional[Sequence[str]] = None,
        context: Optional[Union[str, Sequence[str]]] = None,
    ) -> None:
        if not isinstance(query, str) or not query.strip():
            raise ValueError("query must be a non-empty string")
        normalized_intent = intent.strip().lower() if intent else None
        if normalized_intent and normalized_intent not in (*_INTENT_KEYWORDS, "general"):
            raise ValueError("intent must be a supported intent")
        accepted = self._clean_suggestions(accepted_suggestions)
        rejected = self._clean_suggestions(rejected_suggestions)
        context_items = self._context_items(context)
        self._feedback.append(
            {
                "query": query.strip(),
                "context": context_items,
                "intent": normalized_intent,
                "accepted": accepted,
                "rejected": rejected,
            }
        )
        self._save_feedback()

    def _predict_intent(self, query, context_items):
        query_tokens = self._tokens(query)
        context_tokens = self._tokens(" ".join(context_items))
        scores = defaultdict(float)
        for intent, keywords in _INTENT_KEYWORDS.items():
            scores[intent] += sum(
                1 if keyword in {"how", "why"} else 2
                for keyword in query_tokens & keywords
            )
            scores[intent] += sum(
                0.5 if keyword in {"how", "why"} else 1
                for keyword in context_tokens & keywords
            )

        query_context_tokens = self._tokens(query + " " + " ".join(context_items))
        for example in self._feedback:
            if not example["intent"]:
                continue
            similarity = self._similarity(query_context_tokens, self._example_tokens(example))
            if similarity:
                scores[example["intent"]] += 3 * similarity

        ranking = sorted(
            (*_INTENT_KEYWORDS, "general"),
            key=lambda item: (-scores[item], item),
        )
        best, second = ranking[:2]
        if scores[best] == 0:
            return "general", 0.35
        total = sum(scores.values())
        confidence = min(
            0.95,
            0.35
            + min(0.3, 0.075 * scores[best])
            + 0.25 * (scores[best] / total)
            + 0.05 * ((scores[best] - scores[second]) / scores[best]),
        )
        return best, round(confidence, 2)

    def _rank_follow_ups(self, query, context_items, intent, limit):
        topic = self._topic(query)
        candidates = [
            (text.format(topic=topic), 0.5)
            for text in _FOLLOW_UPS[intent]
        ]
        search_tokens = self._tokens(query + " " + " ".join(context_items))
        learned_scores = defaultdict(float)
        for example in self._feedback:
            similarity = self._similarity(search_tokens, self._example_tokens(example))
            if similarity == 0:
                continue
            for suggestion in example["accepted"]:
                learned_scores[suggestion] += similarity
            for suggestion in example["rejected"]:
                learned_scores[suggestion] -= similarity

        scored = [(text, score + learned_scores[text]) for text, score in candidates]
        for suggestion, score in learned_scores.items():
            if score > 0 and all(suggestion != text for text, _ in scored):
                scored.append((suggestion, 0.5 + score))
        scored.sort(key=lambda item: (-item[1], item[0]))
        return [text for text, score in scored if score > 0][:limit]

    def _load_feedback(self):
        if self.storage_path is None or not self.storage_path.exists():
            return []
        try:
            data = json.loads(self.storage_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        if not isinstance(data, dict) or data.get("version") != 1:
            return []
        feedback = data.get("feedback")
        if not isinstance(feedback, list):
            return []
        valid_feedback = []
        valid_intents = (None, *_INTENT_KEYWORDS, "general")
        for item in feedback:
            if not isinstance(item, dict) or not isinstance(item.get("query"), str):
                continue
            context = item.get("context", [])
            accepted = item.get("accepted", [])
            rejected = item.get("rejected", [])
            intent = item.get("intent")
            if (
                not isinstance(context, list)
                or not all(isinstance(value, str) for value in context)
                or not isinstance(accepted, list)
                or not all(isinstance(value, str) for value in accepted)
                or not isinstance(rejected, list)
                or not all(isinstance(value, str) for value in rejected)
                or intent not in valid_intents
            ):
                continue
            valid_feedback.append(
                {
                    "query": item["query"],
                    "context": context,
                    "intent": intent,
                    "accepted": accepted,
                    "rejected": rejected,
                }
            )
        return valid_feedback

    def _save_feedback(self):
        if self.storage_path is None:
            return
        self.storage_path.parent.mkdir(parents=True, exist_ok=True)
        temporary_path = self.storage_path.with_name(self.storage_path.name + ".tmp")
        temporary_path.write_text(
            json.dumps({"version": 1, "feedback": self._feedback}, ensure_ascii=False),
            encoding="utf-8",
        )
        temporary_path.replace(self.storage_path)

    @classmethod
    def _context_items(cls, context):
        if context is None:
            return []
        items = [context] if isinstance(context, str) else context
        if not isinstance(items, Sequence):
            raise ValueError("context must be a string or a sequence of strings")
        if any(not isinstance(item, str) for item in items):
            raise ValueError("context items must be strings")
        return [item.strip() for item in items if item.strip()]

    @staticmethod
    def _clean_suggestions(suggestions):
        if suggestions is None:
            return []
        if isinstance(suggestions, str):
            suggestions = [suggestions]
        if not isinstance(suggestions, Sequence) or any(
            not isinstance(item, str) for item in suggestions
        ):
            raise ValueError("suggestions must be a string or a sequence of strings")
        return list(dict.fromkeys(item.strip() for item in suggestions if item.strip()))

    @staticmethod
    def _tokens(text):
        return {
            token for token in _TOKEN_RE.findall(text.lower())
            if token not in _STOP_WORDS
        }

    @staticmethod
    def _similarity(left, right):
        if not left or not right:
            return 0
        return len(left & right) / len(left | right)

    @classmethod
    def _example_tokens(cls, example):
        return cls._tokens(
            example["query"] + " " + " ".join(example.get("context", []))
        )

    @staticmethod
    def _topic(query):
        topic = re.sub(
            r"^(?:please\s+)?(?:can you|could you|would you|what is|what are|"
            r"how do i|how can i|how to|why does|why is|explain|describe|"
            r"define|compare|summarize|summarise|write|create|plan|fix|solve)"
            r"\s*",
            "",
            query,
            flags=re.IGNORECASE,
        ).strip(" \t\r\n?.!,:;")
        return topic or query.strip(" \t\r\n?.!,:;")
