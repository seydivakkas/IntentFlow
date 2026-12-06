"""Single local JSON configuration, validated before native inference."""
from dataclasses import dataclass
from pathlib import Path, PureWindowsPath
import hashlib
import json
import math
import re

MODEL_ID = "Qwen/Qwen3.5-4B"
MODEL_VERSION = "unsloth/e87f176479d0855a907a41277aca2f8ee7a09523"
MODEL_SHA256 = "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4"
MODEL_BYTES = 2740937888
RUNTIME_VERSION = "0.3.38"


class FoundationError(RuntimeError):
    """Safe local error; caller must not expose native exception details."""


@dataclass(frozen=True)
class Settings:
    MODEL_PATH: str
    MODEL_CHECKSUM: str
    MODEL_VERSION: str
    DB_PATH: str
    BIND_HOST: str
    BIND_PORT: int
    MAX_CONTEXT_TOKENS: int
    MAX_SUGGESTION_TOKENS: int
    MAX_PROMPT_TOKENS: int
    MAX_RESPONSE_TOKENS: int
    NUM_SUGGESTIONS: int
    TEMPERATURE: float
    TOP_P: float
    SEED: int
    LOG_LEVEL: str
    TELEMETRY_ENABLED: bool
    PROMPT_TEMPLATE_VERSION: str
    N_CTX: int
    N_THREADS: int
    N_GPU_LAYERS: int
    MAX_INPUT_CHARS: int
    TARGET_P95_MS: int
    MAX_RSS_MIB: int
    MAX_VRAM_MIB: int
    MAX_DISK_MIB: int

    def __post_init__(self):
        if self.MODEL_VERSION != MODEL_VERSION or self.MODEL_CHECKSUM != MODEL_SHA256:
            raise FoundationError("MODEL_IDENTITY_MISMATCH")
        if self.BIND_HOST != "127.0.0.1" or self.TELEMETRY_ENABLED is not False:
            raise FoundationError("OFFLINE_CONFIG_REQUIRED")
        if type(self.NUM_SUGGESTIONS) is not int or self.NUM_SUGGESTIONS != 3:
            raise FoundationError("THREE_SUGGESTIONS_REQUIRED")
        for name in ("BIND_PORT", "MAX_CONTEXT_TOKENS", "MAX_SUGGESTION_TOKENS",
                     "MAX_PROMPT_TOKENS", "MAX_RESPONSE_TOKENS", "N_CTX", "N_THREADS",
                     "MAX_INPUT_CHARS", "TARGET_P95_MS", "MAX_RSS_MIB", "MAX_VRAM_MIB",
                     "MAX_DISK_MIB"):
            v = getattr(self, name)
            if type(v) is not int or v <= 0:
                raise FoundationError("INVALID_POSITIVE_INTEGER")
        if not (1 <= self.BIND_PORT <= 65535 and 256 <= self.N_CTX <= 32768):
            raise FoundationError("INVALID_RUNTIME_LIMIT")
        if (self.MAX_CONTEXT_TOKENS + self.MAX_RESPONSE_TOKENS > self.N_CTX or
            self.MAX_PROMPT_TOKENS > self.MAX_CONTEXT_TOKENS or
            self.MAX_SUGGESTION_TOKENS > self.MAX_RESPONSE_TOKENS):
            raise FoundationError("INVALID_TOKEN_BUDGET")
        if type(self.N_GPU_LAYERS) is not int or self.N_GPU_LAYERS < -1:
            raise FoundationError("INVALID_GPU_LAYERS")
        if type(self.SEED) is not int or not 0 <= self.SEED < 2**31:
            raise FoundationError("INVALID_SEED")
        for value, low, high in ((self.TEMPERATURE, 0, 2), (self.TOP_P, 0, 1)):
            if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high:
                raise FoundationError("INVALID_SAMPLING")
        if self.TOP_P == 0 or self.LOG_LEVEL not in ("DEBUG", "INFO", "WARNING", "ERROR"):
            raise FoundationError("INVALID_CONFIG")
        if not isinstance(self.PROMPT_TEMPLATE_VERSION, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", self.PROMPT_TEMPLATE_VERSION):
            raise FoundationError("INVALID_TEMPLATE_VERSION")
        if MODEL_BYTES > self.MAX_DISK_MIB * 1024**2:
            raise FoundationError("MODEL_EXCEEDS_DISK_BUDGET")
        self._relative(self.MODEL_PATH, "models")
        self._relative(self.DB_PATH, "local_data")

    @staticmethod
    def _relative(value, root):
        if not isinstance(value, str) or not value or "\\" in value or ":" in value or "\x00" in value:
            raise FoundationError("INVALID_LOCAL_PATH")
        # Reject Windows device paths, ADS, trailing dots/spaces and control characters
        # even when configuration is inspected on Linux.
        pieces = value.split("/")
        reserved = {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"}
        reserved.update(f"{prefix}{digit}" for prefix in ("COM", "LPT") for digit in "123456789¹²³")
        if any(not p or p in (".", "..") or p.endswith((" ", ".")) or
               any(ord(ch) < 32 or ch in '<>"|?*' for ch in p) or
               p.split(".")[0].rstrip(" ").upper() in reserved for p in pieces):
            raise FoundationError("INVALID_LOCAL_PATH")
        path = Path(value)
        if path.is_absolute() or len(path.parts) < 2 or path.parts[0] != root or ".." in path.parts:
            raise FoundationError("INVALID_LOCAL_PATH")
        return path

    def model_path(self, project_root: Path) -> Path:
        path = self._relative(self.MODEL_PATH, "models")
        if str(project_root).startswith(("//", "\\\\")) or PureWindowsPath(str(project_root)).drive.startswith("\\\\"):
            raise FoundationError("NONLOCAL_PROJECT_ROOT")
        root = project_root.resolve()
        allowed = root / "models"
        candidate = root / path
        # Do not follow a symlink or junction outside the local model directory.
        if allowed.resolve() != allowed or not candidate.resolve().is_relative_to(allowed):
            raise FoundationError("MODEL_PATH_ESCAPE")
        if any(p.is_symlink() for p in (candidate, *candidate.parents) if p == allowed or p.is_relative_to(allowed)):
            raise FoundationError("MODEL_SYMLINK_FORBIDDEN")
        if candidate.suffix.lower() != ".gguf":
            raise FoundationError("INVALID_MODEL_EXTENSION")
        return candidate.resolve()

    @property
    def config_hash(self):
        return hashlib.sha256(json.dumps(self.__dict__, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()

    @classmethod
    def load(cls, path: Path):
        try:
            if str(path).startswith(("//", "\\\\")) or PureWindowsPath(str(path)).drive.startswith("\\\\"):
                raise FoundationError("NONLOCAL_CONFIG_PATH")
            with Path(path).open("rb") as stream:
                raw = stream.read(65537)
            if len(raw) > 65536:
                raise FoundationError("CONFIG_TOO_LARGE")
            def no_duplicates(pairs):
                result = {}
                for k, v in pairs:
                    if k in result:
                        raise FoundationError("DUPLICATE_CONFIG_KEY")
                    result[k] = v
                return result
            data = json.loads(raw, object_pairs_hook=no_duplicates)
            if not isinstance(data, dict):
                raise FoundationError("INVALID_CONFIG")
            return cls(**data)
        except FoundationError:
            raise
        except (OSError, ValueError, TypeError, UnicodeError):
            raise FoundationError("INVALID_OR_MISSING_CONFIG") from None
