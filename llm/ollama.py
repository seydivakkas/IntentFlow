"""Local loopback-only Ollama adapter (127.0.0.1:11434). Never contacts external networks."""
from __future__ import annotations

import http.client
import json
import re
from threading import RLock
import time

from .config import FoundationError
from .metrics import MemorySampler
from .offline import blocked_attempts
from .runtime import GenerationResult

OLLAMA_HOST = "127.0.0.1"
OLLAMA_PORT = 11434
_THINK_BLOCK = re.compile(r"<think>.*?</think>\s*", re.DOTALL | re.IGNORECASE)


def _ollama_request(method: str, path: str, body: dict | None = None, timeout: int = 300) -> dict:
    conn = http.client.HTTPConnection(OLLAMA_HOST, OLLAMA_PORT, timeout=timeout)
    headers = {"Content-Type": "application/json"}
    try:
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        conn.request(method, path, payload, headers)
        resp = conn.getresponse()
        raw = resp.read(32 * 1024 * 1024 + 1)
        if len(raw) > 32 * 1024 * 1024:
            raise FoundationError("OLLAMA_RESPONSE_TOO_LARGE")
        data = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        if resp.status >= 400:
            raise FoundationError("OLLAMA_API_ERROR")
        return data if isinstance(data, dict) else {}
    except FoundationError:
        raise
    except (OSError, http.client.HTTPException, ValueError):
        raise FoundationError("OLLAMA_UNAVAILABLE") from None
    finally:
        conn.close()


def list_ollama_models(timeout: int = 3) -> tuple[bool, list[dict]]:
    """Query local 127.0.0.1:11434/api/tags for already-downloaded Ollama models."""
    try:
        data = _ollama_request("GET", "/api/tags", timeout=timeout)
    except FoundationError:
        return False, []
    result = []
    for item in data.get("models") or []:
        name = str(item.get("name") or "").strip()
        if not name:
            continue
        details = item.get("details") or {}
        result.append({
            "provider": "ollama",
            "name": name,
            "path": f"ollama://{name}",
            "size_bytes": item.get("size"),
            "modified_at": str(item.get("modified_at") or "")[:19],
            "family": details.get("family") or "",
            "parameter_size": details.get("parameter_size") or "",
            "quantization_level": details.get("quantization_level") or "",
        })
    return True, result


class OllamaModel:
    """Drop-in local model adapter talking exclusively to 127.0.0.1:11434."""

    def __init__(self, model_name: str, settings):
        self.model_name = model_name
        self.settings = settings
        self._lock = RLock()
        self._loaded = False
        self.load_error: str | None = None
        self.load_metrics: dict | None = None
        self.verify()

    @property
    def is_loaded(self) -> bool:
        return self._loaded

    def verify(self) -> bool:
        with self._lock:
            available, models = list_ollama_models(timeout=3)
            if not available:
                self._loaded = False
                self.load_error = "OLLAMA_UNAVAILABLE"
                return False
            matched = next((m for m in models if m["name"] == self.model_name), None)
            if not matched:
                self._loaded = False
                self.load_error = "OLLAMA_MODEL_NOT_FOUND"
                return False
            self._loaded = True
            self.load_error = None
            self.load_metrics = {
                "provider": "ollama",
                "model_architecture": matched.get("family") or "",
                "parameter_size": matched.get("parameter_size") or "",
                "quantization_level": matched.get("quantization_level") or "",
                "size_bytes": matched.get("size_bytes"),
            }
            return True

    def tokenize(self, text: str, special: bool = False) -> list[int]:
        raw = str(text or "").encode("utf-8")
        if not raw:
            return []
        # Deterministic fast local byte-to-token approximation for budget checks.
        count = max(1, (len(raw) + 2) // 3)
        return list(range(count))

    def generate(self, messages: list[dict], purpose: str = "answer") -> GenerationResult:
        with self._lock:
            if not self._loaded and not self.verify():
                raise FoundationError(self.load_error or "MODEL_NOT_LOADED")
            before = blocked_attempts()
            start = time.perf_counter()
            limit = (
                int(self.settings.MAX_SUGGESTION_TOKENS)
                if purpose == "suggestions"
                else int(self.settings.MAX_RESPONSE_TOKENS)
            )
            options = {
                "temperature": float(self.settings.TEMPERATURE),
                "top_p": float(self.settings.TOP_P),
                "seed": int(self.settings.SEED),
                "num_ctx": int(self.settings.N_CTX),
                "num_predict": limit,
                "num_thread": int(self.settings.N_THREADS),
            }
            ngl = int(self.settings.N_GPU_LAYERS)
            if ngl >= 0:
                options["num_gpu"] = ngl
            body = {
                "model": self.model_name,
                "messages": messages,
                "stream": False,
                "think": False,
                "options": options,
            }
            if purpose == "suggestions":
                # Keep structured analysis focused and clean.
                body["options"]["temperature"] = min(float(self.settings.TEMPERATURE), 0.3)
            with MemorySampler(ngl != 0) as mem:
                data = _ollama_request("POST", "/api/chat", body=body, timeout=300)
            elapsed_ms = (time.perf_counter() - start) * 1000.0
            msg = data.get("message") or {}
            text = str(msg.get("content") or "")
            text = _THINK_BLOCK.sub("", text).strip()
            if not text:
                raise FoundationError("INVALID_MODEL_OUTPUT")
            prompt_tokens = int(data.get("prompt_eval_count") or len(self.tokenize(json.dumps(messages, ensure_ascii=False))))
            completion_tokens = int(data.get("eval_count") or len(self.tokenize(text)))
            done_reason = str(data.get("done_reason") or "stop")
            if done_reason == "stop":
                finish_reason = "stop"
            else:
                finish_reason = done_reason
            tps = round(completion_tokens / max(elapsed_ms / 1000.0, 1e-9), 3)
            load_ns = data.get("load_duration")
            if isinstance(load_ns, (int, float)) and load_ns > 0 and self.load_metrics is not None:
                self.load_metrics["cold_start_ms"] = round(load_ns / 1e6, 3)
            metrics = {
                **mem.result(),
                "provider": "ollama",
                "model": self.model_name,
                "config_hash": self.settings.config_hash,
                "seed": int(self.settings.SEED),
                "temperature": float(self.settings.TEMPERATURE),
                "top_p": float(self.settings.TOP_P),
                "max_tokens": limit,
                "purpose": purpose,
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "total_tokens": prompt_tokens + completion_tokens,
                "latency_ms": round(elapsed_ms, 3),
                "tokens_per_second_end_to_end": tps,
                "finish_reason": finish_reason,
                "blocked_python_network_attempts": blocked_attempts() - before,
            }
            if metrics["blocked_python_network_attempts"]:
                raise FoundationError("EXTERNAL_NETWORK_ATTEMPT")
            return GenerationResult(text, metrics)

    def close(self) -> None:
        self._loaded = False
