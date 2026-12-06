"""Verification against the pinned public LFS pointer, not a self-generated hash."""
from pathlib import Path
import hashlib
import hmac
from .config import MODEL_BYTES, MODEL_SHA256, FoundationError


def verify_file(path: Path, expected_bytes: int, expected_sha256: str):
    try:
        if not path.is_file():
            raise FoundationError("MODEL_FILE_MISSING")
        if path.stat().st_size != expected_bytes:
            raise FoundationError("MODEL_SIZE_MISMATCH")
        digest = hashlib.sha256()
        count = 0
        with path.open("rb") as stream:
            if stream.read(4) != b"GGUF":
                raise FoundationError("INVALID_GGUF")
            stream.seek(0)
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                count += len(chunk)
                digest.update(chunk)
        sha = digest.hexdigest()
        if count != expected_bytes or not hmac.compare_digest(sha, expected_sha256):
            raise FoundationError("MODEL_CHECKSUM_MISMATCH")
        return {"sha256": sha, "size_bytes": count}
    except OSError:
        raise FoundationError("MODEL_FILE_UNREADABLE") from None


def verify_model(path: Path):
    return verify_file(path, MODEL_BYTES, MODEL_SHA256)
