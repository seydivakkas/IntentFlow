/**
 * Versioned SQLite storage using Node.js built-in node:sqlite (DatabaseSync).
 * 100% compatible with memory/migrations/001.sql and existing local_data/intentflow.sqlite3.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { canonicalJson, digest, PipelineError } from "./acpqe/contracts.js";
import { MODEL_BYTES, type BaseSettings } from "./config.js";

export const SCHEMA_VERSION = 1;

export function uid(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

export function nowIso(): string {
  // Microsecond-like ISO UTC string matching Python datetime.now(timezone.utc).isoformat()
  return new Date().toISOString().replace("Z", "+00:00");
}

export interface ConversationRow {
  id: string;
  created_at: string;
  consent: number;
  learning_epoch: number;
}

export interface HistoryRow {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at?: string;
}

export class Database {
  public readonly root: string;
  public readonly dbPath: string;
  public readonly maxBytes: number;
  private readonly migrationPath: string;

  constructor(root: string, settings: BaseSettings) {
    this.root = path.resolve(root);
    this.dbPath = path.resolve(this.root, settings.DB_PATH);
    const localDir = path.resolve(this.root, "local_data");
    const rel = path.relative(localDir, this.dbPath);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new PipelineError("DB_PATH_ESCAPE");
    }
    if (fs.existsSync(localDir) && fs.lstatSync(localDir).isSymbolicLink()) {
      throw new PipelineError("DB_PATH_ESCAPE");
    }
    if (fs.existsSync(this.dbPath) && fs.lstatSync(this.dbPath).isSymbolicLink()) {
      throw new PipelineError("DB_PATH_ESCAPE");
    }
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true, mode: 0o700 });
    this.maxBytes = settings.MAX_DISK_MIB * 1024 ** 2;
    this.migrationPath = path.resolve(this.root, "memory", "migrations", "001.sql");
    this.initialize();
  }

  public connect(): DatabaseSync {
    const db = new DatabaseSync(this.dbPath);
    db.exec("PRAGMA foreign_keys=ON;");
    db.exec("PRAGMA busy_timeout=10000;");
    db.exec("PRAGMA secure_delete=ON;");
    return db;
  }

  private initialize(): void {
    // Normalize CRLF -> LF to match Python Path.read_text() universal newlines checksum
    const sql = fs.readFileSync(this.migrationPath, "utf8").replace(/\r\n/g, "\n");
    const checksum = digest(sql);
    const db = this.connect();
    try {
      db.exec("PRAGMA journal_mode=WAL;");
      const uvRow = db.prepare("PRAGMA user_version").get() as { user_version: number };
      if (uvRow.user_version === 0) {
        db.exec(
          `BEGIN IMMEDIATE;\n${sql}\nINSERT INTO schema_versions VALUES(1,'${checksum}','${nowIso()}');\nPRAGMA user_version=1;\nCOMMIT;`,
        );
      }
      const verifyUv = db.prepare("PRAGMA user_version").get() as { user_version: number };
      if (verifyUv.user_version !== SCHEMA_VERSION) {
        throw new PipelineError("DB_SCHEMA_VERSION_MISMATCH");
      }
      const row = db
        .prepare("SELECT checksum FROM schema_versions WHERE version=?")
        .get(SCHEMA_VERSION) as { checksum: string } | undefined;
      const fkCheck = db.prepare("PRAGMA foreign_key_check").get();
      if (!row || row.checksum !== checksum || fkCheck) {
        throw new PipelineError("DB_SCHEMA_INTEGRITY_FAILED");
      }
    } finally {
      db.close();
    }
  }

  public checkBudget(): void {
    let total = MODEL_BYTES;
    for (const suffix of ["", "-wal", "-shm"]) {
      const p = this.dbPath + suffix;
      if (fs.existsSync(p)) {
        total += fs.statSync(p).size;
      }
    }
    if (total >= this.maxBytes) {
      throw new PipelineError("LOCAL_DISK_BUDGET_EXCEEDED");
    }
  }

  public transaction<T>(
    fn: (db: DatabaseSync) => T,
    opts: { write?: boolean; enforceBudget?: boolean } = {},
  ): T {
    const write = opts.write ?? false;
    const enforceBudget = opts.enforceBudget ?? true;
    if (write && enforceBudget) {
      this.checkBudget();
    }
    const db = this.connect();
    try {
      db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
      if (write && enforceBudget) {
        const pageRow = db.prepare("PRAGMA page_size").get() as { page_size: number };
        const available = Math.max(1, Math.floor((this.maxBytes - MODEL_BYTES) / pageRow.page_size));
        db.exec(`PRAGMA max_page_count=${available}`);
      }
      const result = fn(db);
      db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // already rolled back
      }
      throw err;
    } finally {
      db.close();
    }
  }

  public audit(db: DatabaseSync, correlationId: string, eventType: string, payload: unknown): void {
    db.prepare("INSERT INTO audit_logs VALUES(?,?,?,?,?)").run(
      uid(),
      correlationId,
      eventType,
      nowIso(),
      canonicalJson(payload),
    );
  }

  public conversation(db: DatabaseSync, cid: string): ConversationRow {
    const row = db.prepare("SELECT * FROM conversations WHERE id=?").get(cid) as ConversationRow | undefined;
    if (!row) {
      throw new PipelineError("CONVERSATION_NOT_FOUND");
    }
    return { ...row };
  }

  public history(db: DatabaseSync, cid: string, limit = 20): HistoryRow[] {
    const rows = db
      .prepare("SELECT id,role,content,created_at FROM messages WHERE conversation_id=? ORDER BY rowid DESC LIMIT ?")
      .all(cid, limit) as unknown as HistoryRow[];
    return rows.reverse().map((r) => ({
      id: String(r.id),
      role: r.role === "assistant" ? "assistant" : "user",
      content: String(r.content),
      created_at: r.created_at ? String(r.created_at) : undefined,
    }));
  }
}
