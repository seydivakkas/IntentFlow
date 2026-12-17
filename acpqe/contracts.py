"""Versioned data passed between the six core modules."""
from dataclasses import dataclass, asdict
import hashlib
import json
import re
import unicodedata

VERSION = 1
INTENTS = (
    "clarify", "summarize", "compare", "transform", "verify",
    "expand", "next_step", "alternative", "practice",
    "debug", "optimize", "code_example", "architecture", "tradeoff",
    "edge_cases", "test_cases", "security", "step_by_step", "deep_dive",
    "real_world", "analogy", "checklist", "troubleshoot", "refactor",
)
LABELS = dict(zip(INTENTS, (
    "Netleştirme", "Özetleme", "Karşılaştırma", "Dönüştürme", "Doğrulama",
    "Genişletme", "Sonraki adım", "Alternatif yaklaşım", "Alıştırma",
    "Hata ayıklama", "Optimizasyon", "Kod örneği", "Mimari tasarım", "Artı/eksi analizi",
    "Sınır durumları", "Test senaryosu", "Güvenlik incelemesi", "Adım adım rehber", "Derinlemesine analiz",
    "Gerçek dünya örneği", "Analoji ile anlatım", "Kontrol listesi", "Sorun giderme", "Yeniden düzenleme",
)))


class PipelineError(RuntimeError):
    pass


def json_text(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def obj(value):
    return asdict(value)


def words(text):
    return set(re.findall(r"[^\W\d_]{2,}", unicodedata.normalize("NFKC", text).casefold(), re.UNICODE))


def overlap(a, b):
    x, y = words(a), words(b)
    return len(x & y) / max(1, len(x | y))


def strip_json_fences(text):
    cleaned = str(text or "").strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        cleaned = "\n".join(lines).strip()
    return cleaned


def strict_json(text):
    def pairs(items):
        result = {}
        for k, v in items:
            if k in result:
                raise ValueError("duplicate key")
            result[k] = v
        return result
    def bad(value):
        raise ValueError(value)
    return json.loads(strip_json_fences(text), object_pairs_hook=pairs, parse_constant=bad)


@dataclass(frozen=True)
class ContextSnapshot:
    source_message_ids: tuple[str, ...]
    current_query: str
    answer: str
    history: tuple[dict, ...]
    summary: str
    token_count: int
    truncated: bool
    input_hash: str
    schema_version: int = VERSION


@dataclass(frozen=True)
class IntentResult:
    current: str
    next_intent: str
    confidence: float
    features: dict
    source: str
    schema_version: int = VERSION


@dataclass(frozen=True)
class CandidateQuery:
    id: str
    label: str
    intent: str
    source: str
    schema_version: int = VERSION


@dataclass(frozen=True)
class RankedSuggestion:
    candidate: CandidateQuery
    score: float
    rank: int
    features: dict
    schema_version: int = VERSION


@dataclass(frozen=True)
class ExpandedPrompt:
    text: str
    template_version: str
    template_hash: str
    input_hash: str
    prompt_hash: str
    token_count: int
    schema_version: int = VERSION


@dataclass(frozen=True)
class BehaviorEvent:
    candidate_id: str
    event_type: str
    intent: str
    epoch: int
    schema_version: int = VERSION
