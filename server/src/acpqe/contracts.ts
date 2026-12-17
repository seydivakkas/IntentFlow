/**
 * Versioned contracts and deterministic utilities shared across the 6 ACPQE core modules.
 */
import crypto from "node:crypto";
import { INTENTS, INTENT_LABELS, type IntentKey } from "../../../shared/types.js";

export { INTENTS, INTENT_LABELS };
export type { IntentKey };

export const SCHEMA_VERSION = 1;

export class PipelineError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "PipelineError";
  }
}

export class FoundationError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "FoundationError";
  }
}

/**
 * Deterministic canonical JSON matching Python's:
 * json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new PipelineError("INVALID_JSON_NUMBER");
    }
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (const k of keys) {
      const v = record[k];
      if (v === undefined) continue;
      parts.push(JSON.stringify(k) + ":" + canonicalJson(v));
    }
    return "{" + parts.join(",") + "}";
  }
  throw new PipelineError("UNSERIALIZABLE_JSON");
}

export function digest(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function words(text: string): Set<string> {
  const normalized = String(text ?? "").normalize("NFKC").toLowerCase();
  const matches = normalized.match(/\p{L}{2,}/gu) ?? [];
  return new Set(matches);
}

export function overlap(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  let inter = 0;
  for (const w of x) {
    if (y.has(w)) inter += 1;
  }
  const union = x.size + y.size - inter;
  return inter / Math.max(1, union);
}

export function stripJsonFences(text: string): string {
  let cleaned = String(text ?? "").trim();
  if (cleaned.startsWith("```")) {
    const lines = cleaned.split(/\r?\n/);
    if (lines.length > 0 && lines[0].startsWith("```")) {
      lines.shift();
    }
    if (lines.length > 0 && lines[lines.length - 1].trim() === "```") {
      lines.pop();
    }
    cleaned = lines.join("\n").trim();
  }
  return cleaned;
}

/**
 * Strict JSON parser rejecting NaN/Infinity and duplicate keys inside objects.
 */
export function strictJson(text: string): unknown {
  const src = stripJsonFences(text);
  // Quick duplicate-key scan on parsed token stream using recursive descent parser
  let pos = 0;
  const n = src.length;

  const skipWs = (): void => {
    while (pos < n) {
      const c = src.charCodeAt(pos);
      if (c === 32 || c === 9 || c === 10 || c === 13) pos += 1;
      else break;
    }
  };

  const parseString = (): string => {
    if (src[pos] !== '"') throw new Error("expected string");
    const start = pos;
    pos += 1;
    while (pos < n) {
      const ch = src[pos];
      if (ch === "\\") {
        pos += 2;
      } else if (ch === '"') {
        pos += 1;
        return JSON.parse(src.slice(start, pos)) as string;
      } else {
        pos += 1;
      }
    }
    throw new Error("unterminated string");
  };

  const parseValue = (): unknown => {
    skipWs();
    if (pos >= n) throw new Error("unexpected end");
    const ch = src[pos];
    if (ch === "{") {
      pos += 1;
      skipWs();
      const obj: Record<string, unknown> = {};
      if (src[pos] === "}") {
        pos += 1;
        return obj;
      }
      while (true) {
        skipWs();
        const key = parseString();
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
          throw new Error("duplicate key");
        }
        skipWs();
        if (src[pos] !== ":") throw new Error("expected colon");
        pos += 1;
        obj[key] = parseValue();
        skipWs();
        if (src[pos] === ",") {
          pos += 1;
          continue;
        }
        if (src[pos] === "}") {
          pos += 1;
          return obj;
        }
        throw new Error("expected comma or }");
      }
    }
    if (ch === "[") {
      pos += 1;
      skipWs();
      const arr: unknown[] = [];
      if (src[pos] === "]") {
        pos += 1;
        return arr;
      }
      while (true) {
        arr.push(parseValue());
        skipWs();
        if (src[pos] === ",") {
          pos += 1;
          continue;
        }
        if (src[pos] === "]") {
          pos += 1;
          return arr;
        }
        throw new Error("expected comma or ]");
      }
    }
    if (ch === '"') return parseString();
    if (src.startsWith("true", pos)) {
      pos += 4;
      return true;
    }
    if (src.startsWith("false", pos)) {
      pos += 5;
      return false;
    }
    if (src.startsWith("null", pos)) {
      pos += 4;
      return null;
    }
    // Number
    const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(src.slice(pos));
    if (!numMatch) throw new Error("invalid token");
    pos += numMatch[0].length;
    const val = Number(numMatch[0]);
    if (!Number.isFinite(val)) throw new Error("non-finite number");
    return val;
  };

  const result = parseValue();
  skipWs();
  if (pos !== n) throw new Error("trailing characters");
  return result;
}

export interface ContextSnapshot {
  source_message_ids: string[];
  current_query: string;
  answer: string;
  history: Array<{ role: string; content: string; id: string }>;
  summary: string;
  token_count: number;
  truncated: boolean;
  input_hash: string;
  schema_version: number;
}

export interface IntentResult {
  current: IntentKey;
  next_intent: IntentKey;
  confidence: number;
  features: Record<string, unknown>;
  source: string;
  schema_version: number;
}

export interface CandidateQuery {
  id: string;
  label: string;
  intent: IntentKey;
  source: string;
  schema_version: number;
}

export interface RankedSuggestion {
  candidate: CandidateQuery;
  score: number;
  rank: number;
  features: {
    relevance: number;
    intent_affinity: number;
    learned: number;
    novelty: number;
    contributions: {
      relevance: number;
      intent_affinity: number;
      learned: number;
      novelty: number;
    };
    reason: string;
    pinned: boolean;
    observations: number;
    counts: Record<string, number>;
    weights_version: string;
    weights: {
      relevance: number;
      intent_affinity: number;
      learned: number;
      novelty: number;
    };
    minimum_observations: number;
    smoothing: number;
  };
  schema_version: number;
}

export interface ExpandedPrompt {
  text: string;
  template_version: string;
  template_hash: string;
  input_hash: string;
  prompt_hash: string;
  token_count: number;
  schema_version: number;
}

export interface BehaviorEvent {
  candidate_id: string;
  event_type: "impression" | "click" | "like" | "dislike";
  intent: IntentKey;
  epoch: number;
  schema_version: number;
}
