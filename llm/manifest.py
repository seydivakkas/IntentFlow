"""Verification against the pinned public LFS pointer, not a self-generated hash."""
from pathlib import Path
import hashlib
import hmac
from .config import MODEL_BYTES, MODEL_SHA256, FoundationError


def verify_file(path: Path, expected_bytes: int, expected_sha256: str):
    try:
        if not path.is_file():
            raise FoundationError("MODEL_FILE_MISSING")
        initial = path.stat()
        if initial.st_size != expected_bytes:
            raise FoundationError("MODEL_SIZE_MISMATCH")
        digest = hashlib.sha256()
        count = 0
        with path.open("rb") as stream:
            import os
            opened = os.fstat(stream.fileno())
            if (initial.st_dev, initial.st_ino, initial.st_mtime_ns, initial.st_size) != (opened.st_dev, opened.st_ino, opened.st_mtime_ns, opened.st_size):
                raise FoundationError("MODEL_CHANGED_DURING_VERIFY")
            if stream.read(4) != b"GGUF":
                raise FoundationError("INVALID_GGUF")
            stream.seek(0)
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                count += len(chunk)
                digest.update(chunk)
            final = os.fstat(stream.fileno())
        after = path.stat()
        fingerprint = lambda s: (s.st_dev, s.st_ino, s.st_mtime_ns, s.st_size)
        if fingerprint(initial) != fingerprint(final) or fingerprint(initial) != fingerprint(after):
            raise FoundationError("MODEL_CHANGED_DURING_VERIFY")
        sha = digest.hexdigest()
        if count != expected_bytes or not hmac.compare_digest(sha, expected_sha256):
            raise FoundationError("MODEL_CHECKSUM_MISMATCH")
        return {"sha256": sha, "size_bytes": count}
    except OSError:
        raise FoundationError("MODEL_FILE_UNREADABLE") from None


def verify_model(path: Path):
    return verify_file(path, MODEL_BYTES, MODEL_SHA256)
