"""Versioned SQLite storage, transaction boundaries, bounded local data."""
from contextlib import contextmanager
from pathlib import Path
import os
import sqlite3
from datetime import datetime, timezone
from uuid import uuid4
from acpqe.contracts import PipelineError, digest, json_text

SCHEMA = 1
MIGRATION = Path(__file__).with_name("migrations") / "001.sql"


def uid():
    return uuid4().hex


def now():
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


class Database:
    def __init__(self, root, settings):
        self.root = Path(root).resolve()
        self.path = self.root / settings.DB_PATH
        local = self.root / "local_data"
        if local.resolve() != local or not self.path.resolve().is_relative_to(local) or self.path.is_symlink():
            raise PipelineError("DB_PATH_ESCAPE")
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.max_bytes = settings.MAX_DISK_MIB * 1024**2
        self.model_bytes = __import__("llm.config", fromlist=["MODEL_BYTES"]).MODEL_BYTES
        self.path.touch(mode=0o600, exist_ok=True)
        if os.name != "nt":
            self.path.chmod(0o600)
        self.initialize()

    def connect(self):
        c = sqlite3.connect(self.path, timeout=10)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        c.execute("PRAGMA busy_timeout=10000")
        c.execute("PRAGMA secure_delete=ON")
        return c

    def initialize(self):
        sql = MIGRATION.read_text(encoding="utf-8")
        checksum = digest(sql)
        c = self.connect()
        try:
            c.execute("PRAGMA journal_mode=WAL")
            version = c.execute("PRAGMA user_version").fetchone()[0]
            if version == 0:
                # Migration is static repository SQL, no untrusted interpolated content.
                c.executescript("BEGIN IMMEDIATE;\n" + sql +
                    "\nINSERT INTO schema_versions VALUES(1,'" + checksum +
                    "','" + now() + "');\nPRAGMA user_version=1;\nCOMMIT;")
            if c.execute("PRAGMA user_version").fetchone()[0] != SCHEMA:
                raise PipelineError("DB_SCHEMA_VERSION_MISMATCH")
            row = c.execute("SELECT checksum FROM schema_versions WHERE version=?", (SCHEMA,)).fetchone()
            if row is None or row[0] != checksum or c.execute("PRAGMA foreign_key_check").fetchone():
                raise PipelineError("DB_SCHEMA_INTEGRITY_FAILED")
        finally:
            c.close()

    def check_budget(self):
        total = self.model_bytes + sum(p.stat().st_size for p in (self.path, Path(str(self.path)+"-wal"), Path(str(self.path)+"-shm")) if p.exists())
        if total >= self.max_bytes:
            raise PipelineError("LOCAL_DISK_BUDGET_EXCEEDED")

    @contextmanager
    def transaction(self, write=False, enforce_budget=True):
        if write and enforce_budget:
            self.check_budget()
        c = self.connect()
        try:
            c.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            if write and enforce_budget:
                page = c.execute("PRAGMA page_size").fetchone()[0]
                available = max(1, (self.max_bytes - self.model_bytes) // page)
                c.execute("PRAGMA max_page_count=" + str(int(available)))
            yield c
            c.commit()
        except BaseException:
            c.rollback()
            raise
        finally:
            c.close()

    @staticmethod
    def audit(c, correlation, event, payload):
        # Only caller-controlled event types/counts; no message or exception text.
        c.execute("INSERT INTO audit_logs VALUES(?,?,?,?,?)", (uid(), correlation, event, now(), json_text(payload)))

    @staticmethod
    def conversation(c, cid):
        row = c.execute("SELECT * FROM conversations WHERE id=?", (cid,)).fetchone()
        if row is None:
            raise PipelineError("CONVERSATION_NOT_FOUND")
        return row

    @staticmethod
    def history(c, cid, limit=20):
        rows = c.execute("SELECT id,role,content FROM messages WHERE conversation_id=? ORDER BY rowid DESC LIMIT ?", (cid,limit)).fetchall()
        return [dict(r) for r in reversed(rows)]
