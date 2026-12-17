/**
 * Local JSON configuration loader and validator matching llm/config.py constraints.
 */
import fs from "node:fs";
import path from "node:path";
import {
  VALID_BUDGET_MODES,
  VALID_COMPRESSIONS,
  VALID_OUTPUT_FORMATS,
  VALID_STRATEGIES,
  VALID_SUGGESTION_STYLES,
  type RuntimeConfigData,
} from "../../shared/types.js";
import { canonicalJson, digest, FoundationError, PipelineError, strictJson } from "./acpqe/contracts.js";

export const MODEL_ID = "Qwen/Qwen3.5-2B";
export const MODEL_VERSION = "unsloth/e16cafb2dd14c4371d49ba6447e0e9cb558b4bc9";
export const MODEL_SHA256 = "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223";
export const MODEL_BYTES = 1280835840;

const RESERVED_WIN = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "CONIN$",
  "CONOUT$",
  ...["COM", "LPT"].flatMap((p) =>
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "¹", "²", "³"].map((d) => `${p}${d}`),
  ),
]);

export interface BaseSettings {
  MODEL_PATH: string;
  MODEL_CHECKSUM: string;
  MODEL_VERSION: string;
  DB_PATH: string;
  BIND_HOST: string;
  BIND_PORT: number;
  MAX_CONTEXT_TOKENS: number;
  MAX_SUGGESTION_TOKENS: number;
  MAX_PROMPT_TOKENS: number;
  MAX_RESPONSE_TOKENS: number;
  NUM_SUGGESTIONS: number;
  TEMPERATURE: number;
  TOP_P: number;
  SEED: number;
  LOG_LEVEL: string;
  TELEMETRY_ENABLED: boolean;
  PROMPT_TEMPLATE_VERSION: string;
  N_CTX: number;
  N_THREADS: number;
  N_GPU_LAYERS: number;
  MAX_INPUT_CHARS: number;
  TARGET_P95_MS: number;
  MAX_RSS_MIB: number;
  MAX_VRAM_MIB: number;
  MAX_DISK_MIB: number;
}

export function validateRelativeLocalPath(value: unknown, rootDir: string): string {
  if (typeof value !== "string" || !value || value.includes("\\") || value.includes(":") || value.includes("\0")) {
    throw new FoundationError("INVALID_LOCAL_PATH");
  }
  const pieces = value.split("/");
  if (pieces.length < 2 || pieces[0] !== rootDir) {
    throw new FoundationError("INVALID_LOCAL_PATH");
  }
  for (const p of pieces) {
    if (!p || p === "." || p === ".." || p.endsWith(" ") || p.endsWith(".")) {
      throw new FoundationError("INVALID_LOCAL_PATH");
    }
    for (let i = 0; i < p.length; i += 1) {
      const code = p.charCodeAt(i);
      if (code < 32 || '<>"|?*'.includes(p[i])) {
        throw new FoundationError("INVALID_LOCAL_PATH");
      }
    }
    const base = p.split(".")[0].trimEnd().toUpperCase();
    if (RESERVED_WIN.has(base)) {
      throw new FoundationError("INVALID_LOCAL_PATH");
    }
  }
  return value;
}

export function loadBaseSettings(configPath: string): BaseSettings {
  if (configPath.startsWith("//") || configPath.startsWith("\\\\")) {
    throw new FoundationError("NONLOCAL_CONFIG_PATH");
  }
  let raw: Buffer;
  try {
    raw = fs.readFileSync(configPath);
  } catch {
    throw new FoundationError("INVALID_OR_MISSING_CONFIG");
  }
  if (raw.length > 65536) {
    throw new FoundationError("CONFIG_TOO_LARGE");
  }
  let parsed: unknown;
  try {
    parsed = strictJson(raw.toString("utf8"));
  } catch {
    throw new FoundationError("INVALID_OR_MISSING_CONFIG");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new FoundationError("INVALID_CONFIG");
  }
  const d = parsed as Record<string, unknown>;
  if (d.MODEL_VERSION !== MODEL_VERSION || d.MODEL_CHECKSUM !== MODEL_SHA256) {
    throw new FoundationError("MODEL_IDENTITY_MISMATCH");
  }
  if (d.BIND_HOST !== "127.0.0.1" || d.TELEMETRY_ENABLED !== false) {
    throw new FoundationError("OFFLINE_CONFIG_REQUIRED");
  }
  if (typeof d.NUM_SUGGESTIONS !== "number" || d.NUM_SUGGESTIONS !== 3) {
    throw new FoundationError("THREE_SUGGESTIONS_REQUIRED");
  }
  const posInts = [
    "BIND_PORT",
    "MAX_CONTEXT_TOKENS",
    "MAX_SUGGESTION_TOKENS",
    "MAX_PROMPT_TOKENS",
    "MAX_RESPONSE_TOKENS",
    "N_CTX",
    "N_THREADS",
    "MAX_INPUT_CHARS",
    "TARGET_P95_MS",
    "MAX_RSS_MIB",
    "MAX_VRAM_MIB",
    "MAX_DISK_MIB",
  ] as const;
  for (const key of posInts) {
    const v = d[key];
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) {
      throw new FoundationError("INVALID_POSITIVE_INTEGER");
    }
  }
  const s = d as unknown as BaseSettings;
  if (s.BIND_PORT < 1 || s.BIND_PORT > 65535 || s.N_CTX < 256 || s.N_CTX > 32768) {
    throw new FoundationError("INVALID_RUNTIME_LIMIT");
  }
  if (
    s.MAX_CONTEXT_TOKENS + s.MAX_RESPONSE_TOKENS > s.N_CTX ||
    s.MAX_PROMPT_TOKENS > s.MAX_CONTEXT_TOKENS ||
    s.MAX_SUGGESTION_TOKENS > s.MAX_RESPONSE_TOKENS
  ) {
    throw new FoundationError("INVALID_TOKEN_BUDGET");
  }
  if (!Number.isInteger(s.N_GPU_LAYERS) || s.N_GPU_LAYERS < -1) {
    throw new FoundationError("INVALID_GPU_LAYERS");
  }
  if (!Number.isInteger(s.SEED) || s.SEED < 0 || s.SEED >= 2 ** 31) {
    throw new FoundationError("INVALID_SEED");
  }
  if (
    typeof s.TEMPERATURE !== "number" ||
    !Number.isFinite(s.TEMPERATURE) ||
    s.TEMPERATURE < 0 ||
    s.TEMPERATURE > 2
  ) {
    throw new FoundationError("INVALID_SAMPLING");
  }
  if (typeof s.TOP_P !== "number" || !Number.isFinite(s.TOP_P) || s.TOP_P <= 0 || s.TOP_P > 1) {
    throw new FoundationError("INVALID_SAMPLING");
  }
  if (!["DEBUG", "INFO", "WARNING", "ERROR"].includes(s.LOG_LEVEL)) {
    throw new FoundationError("INVALID_CONFIG");
  }
  if (typeof s.PROMPT_TEMPLATE_VERSION !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(s.PROMPT_TEMPLATE_VERSION)) {
    throw new FoundationError("INVALID_TEMPLATE_VERSION");
  }
  if (MODEL_BYTES > s.MAX_DISK_MIB * 1024 ** 2) {
    throw new FoundationError("MODEL_EXCEEDS_DISK_BUDGET");
  }
  validateRelativeLocalPath(s.MODEL_PATH, "models");
  validateRelativeLocalPath(s.DB_PATH, "local_data");
  return s;
}

export function buildDefaultRuntimeConfig(base: BaseSettings): RuntimeConfigData {
  return {
    ...base,
    MODEL_PROVIDER: "gguf",
    OLLAMA_MODEL: "",
    suggestion_style: "Dengeli",
    output_format: "Yapılandırılmış açıklama",
    intent_threshold: 0.6,
    min_observations: 3,
    smoothing: 4,
    ranking_weights: {
      relevance: 30,
      intent_affinity: 25,
      learned: 35,
      novelty: 10,
    },
    context_strategy: "anchor_recent",
    sliding_window_turns: 4,
    compression_level: "none",
    compression_threshold_pct: 75,
    lock_formulas: true,
    lock_code: true,
    lock_pinned: true,
    budget_mode: "auto_shift",
    tools_enabled: true,
  };
}

export function computeConfigHash(cfg: RuntimeConfigData): string {
  return digest(canonicalJson(cfg));
}

const ALLOWED_PATCH_KEYS = new Set([
  "MODEL_PROVIDER",
  "OLLAMA_MODEL",
  "NUM_SUGGESTIONS",
  "suggestion_style",
  "output_format",
  "MODEL_PATH",
  "TEMPERATURE",
  "TOP_P",
  "SEED",
  "N_CTX",
  "N_THREADS",
  "N_GPU_LAYERS",
  "MAX_CONTEXT_TOKENS",
  "MAX_RESPONSE_TOKENS",
  "MAX_PROMPT_TOKENS",
  "MAX_SUGGESTION_TOKENS",
  "MAX_INPUT_CHARS",
  "intent_threshold",
  "min_observations",
  "smoothing",
  "ranking_weights",
  "context_strategy",
  "sliding_window_turns",
  "compression_level",
  "compression_threshold_pct",
  "lock_formulas",
  "lock_code",
  "lock_pinned",
  "budget_mode",
  "tools_enabled",
]);

export function mergeValidatedConfig(
  base: RuntimeConfigData,
  patch: Record<string, unknown>,
): RuntimeConfigData {
  const merged = structuredClone(base) as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (!ALLOWED_PATCH_KEYS.has(key) || value === undefined || value === null) continue;
    merged[key] = value;
  }

  if (typeof merged.NUM_SUGGESTIONS !== "number" || !Number.isInteger(merged.NUM_SUGGESTIONS) || merged.NUM_SUGGESTIONS < 1 || merged.NUM_SUGGESTIONS > 5) {
    throw new PipelineError("INVALID_SUGGESTION_COUNT");
  }
  if (!VALID_SUGGESTION_STYLES.includes(merged.suggestion_style as RuntimeConfigData["suggestion_style"])) {
    throw new PipelineError("INVALID_SUGGESTION_STYLE");
  }
  if (!VALID_OUTPUT_FORMATS.includes(merged.output_format as RuntimeConfigData["output_format"])) {
    throw new PipelineError("INVALID_OUTPUT_FORMAT");
  }
  const provider = merged.MODEL_PROVIDER ?? "gguf";
  if (provider !== "gguf" && provider !== "ollama") {
    throw new PipelineError("INVALID_MODEL_PROVIDER");
  }
  const ollamaName = String(merged.OLLAMA_MODEL ?? "").trim();
  if (provider === "ollama") {
    if (!ollamaName || ollamaName.length > 128 || /[\r\n\0]/.test(ollamaName)) {
      throw new PipelineError("INVALID_OLLAMA_MODEL");
    }
  }
  merged.OLLAMA_MODEL = ollamaName;

  try {
    validateRelativeLocalPath(merged.MODEL_PATH, "models");
  } catch {
    throw new PipelineError("INVALID_MODEL_PATH");
  }
  if (!String(merged.MODEL_PATH).toLowerCase().endsWith(".gguf")) {
    throw new PipelineError("INVALID_MODEL_EXTENSION");
  }

  for (const key of [
    "N_CTX",
    "N_THREADS",
    "MAX_CONTEXT_TOKENS",
    "MAX_RESPONSE_TOKENS",
    "MAX_PROMPT_TOKENS",
    "MAX_SUGGESTION_TOKENS",
    "MAX_INPUT_CHARS",
    "min_observations",
    "smoothing",
  ]) {
    const v = merged[key];
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) {
      throw new PipelineError("INVALID_POSITIVE_INTEGER");
    }
  }

  const nCtx = merged.N_CTX as number;
  const nThreads = merged.N_THREADS as number;
  if (nCtx < 256 || nCtx > 32768 || nThreads < 1 || nThreads > 64) {
    throw new PipelineError("INVALID_RUNTIME_LIMIT");
  }
  if (
    (merged.MAX_CONTEXT_TOKENS as number) + (merged.MAX_RESPONSE_TOKENS as number) > nCtx ||
    (merged.MAX_PROMPT_TOKENS as number) > (merged.MAX_CONTEXT_TOKENS as number) ||
    (merged.MAX_SUGGESTION_TOKENS as number) > (merged.MAX_RESPONSE_TOKENS as number)
  ) {
    throw new PipelineError("INVALID_TOKEN_BUDGET");
  }

  if (merged.tools_enabled !== undefined && typeof merged.tools_enabled !== "boolean") {
    throw new PipelineError("INVALID_CONFIG");
  }
  merged.tools_enabled = merged.tools_enabled ?? true;
  const ngl = merged.N_GPU_LAYERS;
  if (typeof ngl !== "number" || !Number.isInteger(ngl) || ngl < -1 || ngl > 256) {
    throw new PipelineError("INVALID_GPU_LAYERS");
  }
  const seed = merged.SEED;
  if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed >= 2 ** 31) {
    throw new PipelineError("INVALID_SEED");
  }

  for (const [key, lo, hi] of [
    ["TEMPERATURE", 0, 2],
    ["TOP_P", 0.05, 1],
    ["intent_threshold", 0, 1],
  ] as const) {
    const val = merged[key];
    if (typeof val !== "number" || !Number.isFinite(val) || val < lo || val > hi) {
      throw new PipelineError("INVALID_SAMPLING");
    }
  }

  if (
    (merged.min_observations as number) < 1 ||
    (merged.min_observations as number) > 20 ||
    (merged.smoothing as number) < 1 ||
    (merged.smoothing as number) > 20
  ) {
    throw new PipelineError("INVALID_LEARNING_PARAMS");
  }

  const rw = merged.ranking_weights;
  if (!rw || typeof rw !== "object" || Array.isArray(rw)) {
    throw new PipelineError("INVALID_RANKING_WEIGHTS");
  }
  const rwObj = rw as Record<string, unknown>;
  const cleanRw = { relevance: 0, intent_affinity: 0, learned: 0, novelty: 0 };
  for (const rk of ["relevance", "intent_affinity", "learned", "novelty"] as const) {
    const val = rwObj[rk] ?? 0;
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
      throw new PipelineError("INVALID_RANKING_WEIGHTS");
    }
    cleanRw[rk] = val;
  }
  if (cleanRw.relevance + cleanRw.intent_affinity + cleanRw.learned + cleanRw.novelty <= 0) {
    throw new PipelineError("INVALID_RANKING_WEIGHTS");
  }
  merged.ranking_weights = cleanRw;

  if (!VALID_STRATEGIES.includes(merged.context_strategy as RuntimeConfigData["context_strategy"])) {
    throw new PipelineError("INVALID_CONTEXT_STRATEGY");
  }
  const swt = merged.sliding_window_turns;
  if (typeof swt !== "number" || !Number.isInteger(swt) || swt < 1 || swt > 20) {
    throw new PipelineError("INVALID_SLIDING_WINDOW_TURNS");
  }
  if (!VALID_COMPRESSIONS.includes(merged.compression_level as RuntimeConfigData["compression_level"])) {
    throw new PipelineError("INVALID_COMPRESSION_LEVEL");
  }
  const ctp = merged.compression_threshold_pct;
  if (typeof ctp !== "number" || !Number.isInteger(ctp) || ctp < 30 || ctp > 95) {
    throw new PipelineError("INVALID_COMPRESSION_THRESHOLD");
  }
  for (const lockKey of ["lock_formulas", "lock_code", "lock_pinned"]) {
    if (typeof merged[lockKey] !== "boolean") {
      throw new PipelineError("INVALID_CONTEXT_LOCK");
    }
  }
  if (!VALID_BUDGET_MODES.includes(merged.budget_mode as RuntimeConfigData["budget_mode"])) {
    throw new PipelineError("INVALID_BUDGET_MODE");
  }

  return merged as unknown as RuntimeConfigData;
}

export function resolveSafeModelFile(projectRoot: string, relModelPath: string): string {
  validateRelativeLocalPath(relModelPath, "models");
  const root = path.resolve(projectRoot);
  const allowed = path.join(root, "models");
  const candidate = path.resolve(root, relModelPath);
  const rel = path.relative(allowed, candidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new FoundationError("MODEL_PATH_ESCAPE");
  }
  if (fs.existsSync(allowed) && fs.lstatSync(allowed).isSymbolicLink()) {
    throw new FoundationError("MODEL_SYMLINK_FORBIDDEN");
  }
  if (fs.existsSync(candidate) && fs.lstatSync(candidate).isSymbolicLink()) {
    throw new FoundationError("MODEL_SYMLINK_FORBIDDEN");
  }
  if (!candidate.toLowerCase().endsWith(".gguf")) {
    throw new FoundationError("INVALID_MODEL_EXTENSION");
  }
  return candidate;
}
