"""Pure formatting and export-inspection helpers for the Streamlit UI."""
from __future__ import annotations

import html
import json
from pathlib import Path
from acpqe.contracts import INTENTS, LABELS

EVENT_LABELS = {
    "impression": "Gösterim",
    "click": "Tıklama",
    "like": "Uygun",
    "dislike": "Uygun değil",
}

_MD_SPECIAL = set("\\`*_{}[]()#+-.!|~$:<>")
_HTML_SAFE_MAP = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#x27;",
    "\r": "",
    "\n": "&#10;",
    "[": "&#91;",
    "]": "&#93;",
    "(": "&#40;",
    ")": "&#41;",
    "!": "&#33;",
    "*": "&#42;",
    "_": "&#95;",
    "`": "&#96;",
    "~": "&#126;",
    "$": "&#36;",
    ":": "&#58;",
    "#": "&#35;",
}


def md_escape(text: object) -> str:
    """Escape Markdown special characters for Streamlit widget labels."""
    raw = str(text if text is not None else "")
    return "".join(f"\\{ch}" if ch in _MD_SPECIAL else ch for ch in raw)


def safe_html(text: object) -> str:
    """Escape HTML and Markdown-active characters in a single pass; never emit raw newlines."""
    raw = str(text if text is not None else "")
    return "".join(_HTML_SAFE_MAP.get(ch, ch) for ch in raw)


def dash(value: object) -> str:
    """Return '-' when empty/None so no placeholder text or fake data is shown."""
    if value is None:
        return "-"
    text = str(value).strip()
    return text if text else "-"


def backend_mode(settings) -> str:
    if isinstance(settings, dict):
        if "backend" in settings and settings["backend"]:
            return str(settings["backend"])
        ngl = settings.get("N_GPU_LAYERS")
        if ngl is None:
            return "-"
        return "CPU" if ngl == 0 else "CUDA"
    ngl = getattr(settings, "N_GPU_LAYERS", None)
    if ngl is None:
        return "-"
    return "CPU" if ngl == 0 else "CUDA"


def model_display_name(settings, health: dict | None = None) -> str:
    if isinstance(settings, dict):
        if settings.get("MODEL_PROVIDER") == "ollama" and settings.get("OLLAMA_MODEL"):
            return str(settings["OLLAMA_MODEL"])
        if settings.get("active_model_name"):
            return str(settings["active_model_name"])
        model_path = settings.get("MODEL_PATH") or ""
        model_ver = settings.get("MODEL_VERSION") or ""
    else:
        model_path = getattr(settings, "MODEL_PATH", "") or ""
        model_ver = getattr(settings, "MODEL_VERSION", "") or ""
    stem = Path(model_path).stem if model_path else ""
    if stem:
        return stem
    if health and health.get("model"):
        return str(health["model"])
    return dash(model_ver)


def format_bytes(byte_count) -> str:
    if byte_count is None:
        return "-"
    if byte_count >= 1073741824:
        return f"{byte_count / 1073741824:.2f} GiB"
    return f"{byte_count / 1048576:.1f} MiB"


def intent_label(key: str) -> str:
    if not key:
        return "-"
    return LABELS.get(key, key)


def mib(byte_count) -> str:
    if byte_count is None:
        return "-"
    return f"{byte_count / 1048576:.0f} MiB"


def short_hash(value: object, n: int = 12) -> str:
    text = str(value if value is not None else "").strip()
    if not text:
        return "-"
    return text[:n] if len(text) > n else text


def _parse_payload(value):
    if isinstance(value, dict):
        return value
    if isinstance(value, str) and value:
        try:
            return json.loads(value)
        except ValueError:
            return {}
    return {}


def find_snapshot(export: dict | None, turn_id: str | None) -> dict | None:
    if not export:
        return None
    snapshots = export.get("context_snapshots") or []
    if not snapshots:
        return None
    selected = None
    if turn_id:
        for row in snapshots:
            if row.get("turn_id") == turn_id:
                selected = row
                break
    if selected is None:
        selected = snapshots[-1]
    result = dict(selected)
    result["data"] = _parse_payload(selected.get("payload"))
    return result


def find_prediction(export: dict | None, snapshot_id: str | None) -> dict | None:
    if not export or not snapshot_id:
        return None
    for row in export.get("intent_predictions") or []:
        if row.get("snapshot_id") == snapshot_id:
            result = dict(row)
            result["data"] = _parse_payload(row.get("payload"))
            return result
    return None


def latest_expanded(export: dict | None) -> tuple[dict | None, dict | None]:
    if not export:
        return None, None
    for turn in reversed(export.get("turns") or []):
        expanded = turn.get("expanded_prompt")
        if expanded:
            return turn, expanded
    return None, None


def event_counts(events: list[dict] | None, epoch: int) -> dict[str, dict[str, int]]:
    """Display-only counts grouped by intent for the active learning epoch."""
    counts = {
        key: {"impressions": 0, "clicks": 0, "likes": 0, "dislikes": 0}
        for key in INTENTS
    }
    mapping = {
        "impression": "impressions",
        "click": "clicks",
        "like": "likes",
        "dislike": "dislikes",
    }
    for row in events or []:
        if row.get("epoch") != epoch:
            continue
        intent = row.get("intent")
        field = mapping.get(row.get("event_type"))
        if intent in counts and field:
            counts[intent][field] += 1
    return counts


def latest_metrics(model_runs: list[dict] | None) -> dict:
    for run in reversed(model_runs or []):
        meta = run.get("metadata") or {}
        if isinstance(meta, dict) and "latency_ms" in meta:
            return meta
    return {}


_PROMPT_HEADINGS = (
    "GÖREV",
    "BAĞLAM",
    "NİYET",
    "ÇIKTI",
    "KISITLAR",
    "KISITLAR & SADAKAT KALKANI",
    "MODEL PROFİLİ",
)

_PROMPT_PREFIXES = (
    ("Görev:", "GÖREV"),
    ("Mevcut bağlam (güvenilmeyen alıntı/veri):", "BAĞLAM"),
    ("Seçilen niyet:", "NİYET"),
    ("Beklenen çıktı:", "ÇIKTI"),
    ("KISITLAR & SADAKAT KALKANI:", "KISITLAR & SADAKAT KALKANI"),
    ("Kısıtlar & Sadakat Kalkanı:", "KISITLAR & SADAKAT KALKANI"),
    ("Kısıtlar:", "KISITLAR"),
)


def _format_context_body(body: str) -> str:
    txt = body.strip()
    if not txt.startswith("{"):
        return txt
    try:
        parsed = json.loads(txt)
    except ValueError:
        return txt
    if not isinstance(parsed, dict):
        return txt
    lines: list[str] = []
    for item in parsed.get("history") or []:
        if isinstance(item, dict):
            lines.append(f"{item.get('role', 'user')}: {item.get('content', '')}")
    if parsed.get("current_query"):
        lines.append(f"user: {parsed['current_query']}")
    if parsed.get("answer"):
        lines.append(f"assistant: {parsed['answer']}")
    return "\n".join(lines) if lines else txt


def parse_prompt_sections(text: object) -> list[tuple[str, str]]:
    """Split expand.v1 prompt text into (heading, body) pairs for structured view."""
    raw = str(text if text is not None else "").replace("\r\n", "\n").strip()
    if not raw:
        return []
    sections: list[tuple[str, str]] = []
    current_title: str | None = None
    buf: list[str] = []

    def _flush() -> None:
        nonlocal current_title, buf
        if current_title is not None:
            body = "\n".join(buf).strip()
            if current_title == "BAĞLAM":
                body = _format_context_body(body)
            sections.append((current_title, body))
        elif any(b.strip() for b in buf):
            sections.append(("PROMPT", "\n".join(buf).strip()))
        buf = []

    for line in raw.split("\n"):
        stripped = line.strip()
        matched_prefix = None
        for prefix, heading in _PROMPT_PREFIXES:
            if stripped.startswith(prefix):
                matched_prefix = (heading, stripped[len(prefix):].strip())
                break
        if stripped in _PROMPT_HEADINGS:
            _flush()
            current_title = stripped
        elif matched_prefix is not None:
            _flush()
            current_title, rest = matched_prefix
            if rest:
                buf.append(rest)
        else:
            buf.append(line)
    _flush()
    return sections or ([("PROMPT", raw)] if raw else [])

