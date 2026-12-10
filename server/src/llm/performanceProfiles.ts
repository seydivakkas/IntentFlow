import type { RuntimeConfigData, RuntimeProfile, PerformanceProfileId, SampleSummary, PerformanceGroup } from "../../../shared/types.js";
import type { ChatMessage } from "./types.js";
import { PipelineError } from "../acpqe/contracts.js";

// Named, explicit presets; automatic offload is delegated to Ollama, never a fixed layer count.
export const PROFILES: readonly RuntimeProfile[] = [
  { id: "fast", patch: { N_GPU_LAYERS: -1, N_CTX: 3072, MAX_CONTEXT_TOKENS: 2304, MAX_RESPONSE_TOKENS: 512, MAX_PROMPT_TOKENS: 1024, MAX_SUGGESTION_TOKENS: 256 } },
  { id: "balanced", patch: { N_GPU_LAYERS: -1, N_CTX: 4096, MAX_CONTEXT_TOKENS: 3072, MAX_RESPONSE_TOKENS: 768, MAX_PROMPT_TOKENS: 1536, MAX_SUGGESTION_TOKENS: 384 } },
  { id: "quality", patch: { N_GPU_LAYERS: -1, N_CTX: 6144, MAX_CONTEXT_TOKENS: 4608, MAX_RESPONSE_TOKENS: 1024, MAX_PROMPT_TOKENS: 2048, MAX_SUGGESTION_TOKENS: 512 } },
];
export function activeProfile(cfg: RuntimeConfigData): PerformanceProfileId | "custom" {
  if (cfg.MODEL_PROVIDER !== "ollama") return "custom";
  return PROFILES.find(({patch}) => Object.entries(patch).every(([key, value]) => cfg[key as keyof RuntimeConfigData] === value))?.id ?? "custom";
}

// This is a conservative estimate, not Ollama's native tokenizer. Reserve wrapper margin.
export function estimatedTextTokens(messages: ChatMessage[], tokenize: (s: string) => number[]): number {
  return 64 + messages.reduce((n, m) => n + 16 + tokenize(m.content).length, 0);
}
export function outputBudget(cfg: RuntimeConfigData, purpose: string, messages: ChatMessage[], tokenize: (s: string) => number[]): { limit: number; estimated: number | null } {
  const max = purpose === "suggestions" ? cfg.MAX_SUGGESTION_TOKENS : cfg.MAX_RESPONSE_TOKENS;
  // Image token cost is provider-dependent; do not claim a text-only estimate covers it.
  if (activeProfile(cfg) === "custom" || messages.some(m => m.images?.length)) return {limit: max, estimated: null};
  const estimated = estimatedTextTokens(messages, tokenize);
  const available = cfg.N_CTX - estimated;
  if (estimated > cfg.MAX_CONTEXT_TOKENS || available < 64) throw new PipelineError("PROMPT_TOKEN_LIMIT");
  // Preserve reserved structured-output budget. Do not silently shrink a JSON envelope.
  if (purpose === "suggestions" && available < max) throw new PipelineError("PROMPT_TOKEN_LIMIT");
  return {limit: Math.min(max, available), estimated};
}
export function summarize(values: number[]): SampleSummary {
  const v = values.filter(x => Number.isFinite(x) && x >= 0).sort((a,b)=>a-b);
  if (!v.length) return {n:0, median:null, p95:null};
  const middle = Math.floor(v.length / 2);
  return {n:v.length, median:v.length % 2 ? v[middle] : (v[middle-1]+v[middle])/2, p95:v[Math.ceil(v.length*.95)-1]};
}
export function performanceGroups(rows: {config_id:string; stage:string; metadata:string}[]): PerformanceGroup[] {
  const grouped = new Map<string, { config_id:string; provider:string; model:string; stage:string; calls:number; latency:number[]; ttft:number[]; decode:number[]; queue_wait:number[]; cache_hit_pct:number[]; cached_tokens:number[]; prefill:number[] }>();
  for (const row of rows) {
    let m: Record<string, unknown>;
    try { m = JSON.parse(row.metadata); } catch { continue; }
    if (!m || typeof m !== "object" || Array.isArray(m)) continue;
    const provider = typeof m.provider === "string" ? m.provider : "unknown";
    const model = typeof m.model === "string" ? m.model : "unknown";
    const key = JSON.stringify([row.config_id, provider, model, row.stage]);
    let g = grouped.get(key);
    if (!g) { g = {config_id:row.config_id,provider,model,stage:row.stage,calls:0,latency:[],ttft:[],decode:[],queue_wait:[],cache_hit_pct:[],cached_tokens:[],prefill:[]}; grouped.set(key,g); }
    g.calls++;
    for (const [field, values] of [["latency_ms",g.latency],["first_visible_token_ms",g.ttft],["ollama_decode_tokens_per_second",g.decode],["inference_queue_wait_ms",g.queue_wait],["ollama_prompt_cache_hit_pct",g.cache_hit_pct],["ollama_prompt_cached_tokens",g.cached_tokens],["ollama_prefill_ms",g.prefill]] as const) {
      const value = m[field]; if (typeof value === "number" && Number.isFinite(value) && value >= 0) values.push(value);
    }
  }
  return Array.from(grouped.values()).map(g=>({config_id:g.config_id,provider:g.provider,model:g.model,stage:g.stage,calls:g.calls,latency:summarize(g.latency),ttft:summarize(g.ttft),decode:summarize(g.decode),queue_wait:summarize(g.queue_wait),cache_hit_pct:summarize(g.cache_hit_pct),cached_tokens:summarize(g.cached_tokens),prefill:summarize(g.prefill)}));
}
