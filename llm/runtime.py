"""Backend-owned, in-process Qwen inference. No service, HTTP or fallback model."""
from dataclasses import dataclass
import hashlib
from importlib.metadata import version, PackageNotFoundError
from pathlib import Path
from threading import RLock
import time

from .config import Settings, FoundationError, MODEL_ID, RUNTIME_VERSION
from .manifest import verify_model
from .offline import install_guard, blocked_attempts
from .budget import plan_prompt, STOP
from .metrics import MemorySampler


@dataclass(frozen=True)
class GenerationResult:
    text: str
    metrics: dict


def _hash_local_gguf(path: Path) -> dict:
    if not path.is_file():
        raise FoundationError("MODEL_NOT_FOUND")
    h = hashlib.sha256()
    total = 0
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            total += len(chunk)
            h.update(chunk)
    return {
        "model_path": path.name,
        "model_sha256": h.hexdigest(),
        "model_size_bytes": total,
        "manifest_mode": "dynamic_local_gguf",
    }


class LocalModel:
    def __init__(self, settings: Settings, project_root: Path):
        self.settings = settings
        self._lock = RLock()
        self._model = None
        self._root = Path(project_root)
        self.manifest = None
        self.load_metrics = None
        self.load_error: str | None = None

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def load(self, strict_manifest: bool = True):
        with self._lock:
            if self._model is not None:
                return self
            start = time.perf_counter()
            before = blocked_attempts()
            model = None
            self.load_error = None
            try:
                install_guard()
                path = self.settings.model_path(self._root)
                self.manifest = verify_model(path) if strict_manifest else _hash_local_gguf(path)
                if strict_manifest and version("llama-cpp-python") != RUNTIME_VERSION:
                    raise FoundationError("RUNTIME_VERSION_MISMATCH")
                from llama_cpp import Llama, llama_supports_gpu_offload, llama_print_system_info
                if self.settings.N_GPU_LAYERS != 0 and not llama_supports_gpu_offload():
                    raise FoundationError("GPU_OFFLOAD_UNAVAILABLE")
                with MemorySampler(self.settings.N_GPU_LAYERS != 0) as mem:
                    model = Llama(model_path=str(path), n_ctx=self.settings.N_CTX,
                                  n_threads=self.settings.N_THREADS,
                                  n_gpu_layers=self.settings.N_GPU_LAYERS,
                                  seed=self.settings.SEED, verbose=False)
                    markers = [model.tokenize(tag.encode(), add_bos=False, special=True)
                               for tag in ("<|im_start|>", "<|im_end|>", "<|endoftext|>")]
                    if strict_manifest and (any(len(ids) != 1 for ids in markers) or len({ids[0] for ids in markers}) != 3):
                        raise FoundationError("TOKENIZER_SPECIAL_TOKEN_MISMATCH")
                    native_info = llama_print_system_info()
                    if isinstance(native_info, bytes):
                        native_info = native_info.decode("utf-8", errors="replace")
                    if strict_manifest and model.metadata.get("general.architecture") != "qwen35":
                        raise FoundationError("MODEL_ARCHITECTURE_MISMATCH")
                    if model.n_ctx() < self.settings.N_CTX:
                        raise FoundationError("RUNTIME_CONTEXT_TOO_SMALL")
                self.load_metrics = {**mem.result(), "cold_start_ms": round((time.perf_counter()-start)*1000, 3),
                    "native_runtime_info": str(native_info), "gpu_layers_requested": self.settings.N_GPU_LAYERS,
                    "gpu_offload_supported": bool(llama_supports_gpu_offload()),
                    "model_architecture": str(model.metadata.get("general.architecture", "")),
                    "special_token_ids": [ids[0] for ids in markers if ids],
                    "blocked_python_network_attempts": blocked_attempts()-before}
                if self.load_metrics["blocked_python_network_attempts"]:
                    raise FoundationError("EXTERNAL_NETWORK_ATTEMPT")
                self._check_memory(self.load_metrics)
                self._model = model
                return self
            except PackageNotFoundError:
                self.load_error = "RUNTIME_NOT_INSTALLED"
                raise FoundationError("RUNTIME_NOT_INSTALLED") from None
            except ModuleNotFoundError:
                self.load_error = "RUNTIME_NOT_INSTALLED"
                raise FoundationError("RUNTIME_NOT_INSTALLED") from None
            except FoundationError as exc:
                self.load_error = str(exc)
                if model is not None:
                    model.close()
                raise
            except Exception:
                self.load_error = "MODEL_LOAD_FAILED"
                if model is not None:
                    model.close()
                raise FoundationError("MODEL_LOAD_FAILED") from None

    def reload(self, new_settings, strict_manifest: bool = False):
        with self._lock:
            self.close()
            self.settings = new_settings
            self.manifest = None
            self.load_metrics = None
            return self.load(strict_manifest=strict_manifest)

    def _check_memory(self, metrics):
        if metrics["peak_rss_bytes_sampled"] > self.settings.MAX_RSS_MIB * 1024**2:
            raise FoundationError("RSS_BUDGET_EXCEEDED")
        vram = metrics["peak_vram_bytes_sampled"]
        if vram is not None and vram > self.settings.MAX_VRAM_MIB * 1024**2:
            raise FoundationError("VRAM_BUDGET_EXCEEDED")

    def tokenize(self, text, special=False):
        with self._lock:
            if self._model is None:
                raise FoundationError("MODEL_NOT_LOADED")
            return self._model.tokenize(text.encode("utf-8"), add_bos=False, special=special)

    def generate(self, messages, purpose="answer"):
        with self._lock:
            if self._model is None:
                raise FoundationError("MODEL_NOT_LOADED")
            before = blocked_attempts()
            start = time.perf_counter()
            try:
                plan, limit = plan_prompt(messages, self.tokenize, self.settings, purpose)
                self._model.reset()
                inference_start = time.perf_counter()
                with MemorySampler(self.settings.N_GPU_LAYERS != 0) as mem:
                    raw = self._model.create_completion(
                        prompt=list(plan.tokens), max_tokens=limit, temperature=self.settings.TEMPERATURE,
                        top_p=self.settings.TOP_P, seed=self.settings.SEED, stop=STOP, echo=False, stream=False)
                inference_ms = (time.perf_counter()-inference_start)*1000
                choice = raw["choices"][0]
                usage = raw["usage"]
                answer = choice["text"].strip()
                if not answer or any(tag in answer for tag in ("<think>", "</think>", "<tool_call>", "</tool_call>", "<tool_response>", "</tool_response>", "<function=", "</function>", "<parameter=", "</parameter>", "<|")):
                    raise FoundationError("INVALID_MODEL_OUTPUT")
                prompt_tokens, completion_tokens = usage["prompt_tokens"], usage["completion_tokens"]
                if prompt_tokens != len(plan.tokens) or not 0 < completion_tokens <= limit:
                    raise FoundationError("RUNTIME_TOKEN_ACCOUNTING_MISMATCH")
                elapsed = (time.perf_counter()-start)*1000
                metrics = {**mem.result(), **self.manifest,
                    "model": MODEL_ID, "model_version": self.settings.MODEL_VERSION,
                    "runtime_version": RUNTIME_VERSION, "config_hash": self.settings.config_hash,
                    "seed": self.settings.SEED, "temperature": self.settings.TEMPERATURE,
                    "top_p": self.settings.TOP_P, "max_tokens": limit, "purpose": purpose,
                    "prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens,
                    "total_tokens": prompt_tokens+completion_tokens, "latency_ms": round(elapsed, 3),
                    "inference_with_sampling_ms": round(inference_ms, 3),
                    "context_reset_requested": True, "gpu_layers_requested": self.settings.N_GPU_LAYERS,
                    "tokens_per_second_end_to_end": round(completion_tokens/max(elapsed/1000, 1e-9), 3),
                    "dropped_turns": plan.dropped_turns, "finish_reason": choice["finish_reason"],
                    "blocked_python_network_attempts": blocked_attempts()-before}
                self._check_memory(metrics)
                if metrics["blocked_python_network_attempts"]:
                    raise FoundationError("EXTERNAL_NETWORK_ATTEMPT")
                return GenerationResult(answer, metrics)
            except FoundationError:
                raise
            except Exception:
                raise FoundationError("LOCAL_INFERENCE_FAILED") from None

    def close(self):
        with self._lock:
            if self._model is not None:
                try:
                    self._model.close()
                finally:
                    self._model = None

    def __enter__(self):
        return self.load()

    def __exit__(self, *_):
        self.close()
