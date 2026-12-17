export const INTENTS = [
  "clarify",
  "summarize",
  "compare",
  "transform",
  "verify",
  "expand",
  "next_step",
  "alternative",
  "practice",
  "debug",
  "optimize",
  "code_example",
  "architecture",
  "tradeoff",
  "edge_cases",
  "test_cases",
  "security",
  "step_by_step",
  "deep_dive",
  "real_world",
  "analogy",
  "checklist",
  "troubleshoot",
  "refactor",
] as const;

export type IntentKey = (typeof INTENTS)[number];

export const INTENT_LABELS: Record<IntentKey, string> = {
  clarify: "Netleştirme",
  summarize: "Özetleme",
  compare: "Karşılaştırma",
  transform: "Dönüştürme",
  verify: "Doğrulama",
  expand: "Genişletme",
  next_step: "Sonraki adım",
  alternative: "Alternatif yaklaşım",
  practice: "Alıştırma",
  debug: "Hata ayıklama",
  optimize: "Optimizasyon",
  code_example: "Kod örneği",
  architecture: "Mimari tasarım",
  tradeoff: "Artı/eksi analizi",
  edge_cases: "Sınır durumları",
  test_cases: "Test senaryosu",
  security: "Güvenlik incelemesi",
  step_by_step: "Adım adım rehber",
  deep_dive: "Derinlemesine analiz",
  real_world: "Gerçek dünya örneği",
  analogy: "Analoji ile anlatım",
  checklist: "Kontrol listesi",
  troubleshoot: "Sorun giderme",
  refactor: "Yeniden düzenleme",
};

export const VALID_STRATEGIES = [
  "sliding_window",
  "anchor_recent",
  "semantic_weighted",
  "hierarchical_tree",
] as const;
export type ContextStrategy = (typeof VALID_STRATEGIES)[number];

export const VALID_COMPRESSIONS = ["none", "extractive", "abstractive"] as const;
export type CompressionLevel = (typeof VALID_COMPRESSIONS)[number];

export const VALID_BUDGET_MODES = ["auto_shift", "manual"] as const;
export type BudgetMode = (typeof VALID_BUDGET_MODES)[number];

export const VALID_SUGGESTION_STYLES = ["Dengeli", "Akademik", "Uygulamalı"] as const;
export type SuggestionStyle = (typeof VALID_SUGGESTION_STYLES)[number];

export const VALID_OUTPUT_FORMATS = [
  "Yapılandırılmış açıklama",
  "Adım adım çözüm",
  "Karşılaştırmalı tablo",
  "Kısa özet",
  "Ayrıntılı teknik açıklama",
] as const;
export type OutputFormat = (typeof VALID_OUTPUT_FORMATS)[number];

export const INTENT_BUDGET_PROFILES: Record<string, readonly [number, number, number, number]> = {
  verify: [18.0, 50.0, 16.0, 16.0],
  security: [18.0, 50.0, 16.0, 16.0],
  edge_cases: [16.0, 50.0, 16.0, 18.0],
  checklist: [16.0, 48.0, 18.0, 18.0],
  compare: [12.0, 44.0, 20.0, 24.0],
  tradeoff: [12.0, 44.0, 20.0, 24.0],
  architecture: [13.0, 43.0, 20.0, 24.0],
  practice: [12.0, 38.0, 20.0, 30.0],
  code_example: [12.0, 36.0, 20.0, 32.0],
  step_by_step: [12.0, 40.0, 20.0, 28.0],
  test_cases: [14.0, 38.0, 20.0, 28.0],
  debug: [14.0, 46.0, 15.0, 25.0],
  troubleshoot: [14.0, 46.0, 15.0, 25.0],
  refactor: [13.0, 45.0, 16.0, 26.0],
  optimize: [13.0, 45.0, 16.0, 26.0],
  summarize: [10.0, 62.0, 14.0, 14.0],
  transform: [12.0, 56.0, 16.0, 16.0],
  deep_dive: [12.0, 43.0, 17.0, 28.0],
  expand: [12.0, 46.0, 18.0, 24.0],
  clarify: [12.5, 52.5, 17.5, 17.5],
  next_step: [12.5, 48.5, 18.0, 21.0],
  alternative: [12.5, 46.5, 19.0, 22.0],
  real_world: [12.0, 46.0, 18.0, 24.0],
  analogy: [12.0, 48.0, 18.0, 22.0],
};

export const DEFAULT_BUDGET_PROFILE: readonly [number, number, number, number] = [12.5, 52.5, 17.5, 17.5];

export type ModelProvider = "gguf" | "ollama";

export interface RankingWeights {
  relevance: number;
  intent_affinity: number;
  learned: number;
  novelty: number;
}

export interface RuntimeConfigData {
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
  MODEL_PROVIDER: ModelProvider;
  OLLAMA_MODEL: string;
  suggestion_style: SuggestionStyle;
  output_format: OutputFormat;
  intent_threshold: number;
  min_observations: number;
  smoothing: number;
  ranking_weights: RankingWeights;
  context_strategy: ContextStrategy;
  sliding_window_turns: number;
  compression_level: CompressionLevel;
  compression_threshold_pct: number;
  lock_formulas: boolean;
  lock_code: boolean;
  lock_pinned: boolean;
  budget_mode: BudgetMode;
}

export interface ConfigView extends RuntimeConfigData {
  active_model_name: string;
  backend: "CPU" | "CUDA";
  config_hash: string;
  model_loaded: boolean;
  model_error: string | null;
  defaults: RuntimeConfigData;
}

export interface ConfigUpdateResult {
  config: ConfigView;
  model_reloaded: boolean;
  reload_error: string | null;
}

export interface LoadMetrics {
  provider?: string;
  model_architecture?: string;
  parameter_size?: string;
  quantization_level?: string;
  size_bytes?: number | null;
  cold_start_ms?: number | null;
}

export interface RuntimeStats {
  conversation_count: number;
  turn_count: number;
  run_count: number;
  p95_latency_ms: number | null;
  avg_tokens_per_second: number | null;
  peak_rss_bytes: number | null;
  peak_vram_bytes: number | null;
  load_metrics: LoadMetrics;
  provider: ModelProvider;
  active_model_name: string;
  model_loaded: boolean;
  model_error: string | null;
  active_model_path: string;
  model_file_exists: boolean;
  model_file_bytes: number | null;
  blocked_network_attempts: number;
  ranking_version: string;
  ranking_weights: RankingWeights;
  raw_ranking_weights: RankingWeights;
  minimum_observations: number;
  smoothing: number;
  intent_threshold: number;
  server_runtime?: string;
}

export interface HealthResponse {
  status: string;
  system: string;
  model: string;
  config_hash: string;
  real_acceptance: string;
  runtime: RuntimeStats;
}

export interface LocalModelItem {
  provider: ModelProvider;
  name: string;
  path: string;
  size_bytes: number | null;
  modified_at: string;
  active: boolean;
  family?: string;
  parameter_size?: string;
  quantization_level?: string;
}

export interface ModelsRegistryResponse {
  ollama_available: boolean;
  ollama: LocalModelItem[];
  gguf: LocalModelItem[];
}

export interface ConversationSummary {
  id: string;
  created_at: string;
  consent: number | boolean;
  learning_epoch: number;
}

export interface MessageRow {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at?: string;
}

export interface SuggestionFeatures {
  relevance: number;
  intent_affinity: number;
  learned: number;
  novelty: number;
  contributions: RankingWeights;
  reason: string;
  pinned: boolean;
  observations: number;
  counts: Record<string, number>;
  weights_version: string;
  weights: RankingWeights;
  minimum_observations: number;
  smoothing: number;
}

export interface RankedSuggestionCard {
  id: string;
  label: string;
  intent: IntentKey;
  source: string;
  score: number;
  rank: number;
  features: SuggestionFeatures;
}

export interface ExpandedPromptPayload {
  text: string;
  template_version: string;
  template_hash: string;
  input_hash: string;
  prompt_hash: string;
  token_count: number;
  schema_version: number;
}

export interface ModelRunRecord {
  stage: string;
  metadata: Record<string, unknown>;
}

export interface TurnResponse {
  schema_version: number;
  conversation_id: string;
  turn_id: string;
  status: "processing" | "complete" | "suggestions_failed";
  error_code: string | null;
  messages: MessageRow[];
  suggestions: RankedSuggestionCard[];
  expanded_prompt: ExpandedPromptPayload | null;
  model_runs: ModelRunRecord[];
  suggestion_preferences?: {style: SuggestionStyle; count: number} | null;
}

export interface ConversationDetail {
  schema_version: number;
  conversation: ConversationSummary;
  messages: MessageRow[];
  latest: TurnResponse | null;
}

export interface PreviewResponse {
  schema_version: number;
  suggestion_id: string;
  label: string;
  intent: IntentKey;
  output_format: string;
  injected_terms: string[];
  expanded_prompt: ExpandedPromptPayload;
}

export interface BudgetAllocation {
  mode: BudgetMode;
  intent: string;
  n_ctx: number;
  segments: {
    system_fidelity: number;
    chat_context: number;
    prompt_expansion: number;
    response_reserve: number;
  };
  percentages: {
    system_fidelity: number;
    chat_context: number;
    prompt_expansion: number;
    response_reserve: number;
  };
}

export interface FidelityItem {
  term: string;
  kind: "formula" | "complexity" | "code" | "constraint";
  in_context: boolean;
  injected: boolean;
  source_message_id: string;
}

export interface FidelityReport {
  score_pct: number;
  total_items: number;
  preserved_count: number;
  dropped_count: number;
  items: FidelityItem[];
}

export interface ContextAuditRow {
  message_id: string;
  turn_index: number;
  role: string;
  preview: string;
  tokens: number;
  pinned: boolean;
  included: boolean;
  compressed: boolean;
  weight: number;
  reason: string;
}

export interface ContextAnalysisResponse {
  schema_version: number;
  conversation_id: string;
  strategy: ContextStrategy;
  sliding_window_turns: number;
  compression_level: CompressionLevel;
  compression_triggered: boolean;
  fill_pct: number;
  compression_threshold_pct: number;
  locks: {
    formulas: boolean;
    code: boolean;
    pinned: boolean;
  };
  pinned_message_ids: string[];
  injected_terms: string[];
  audit_rows: ContextAuditRow[];
  fidelity: FidelityReport;
  budget: BudgetAllocation;
  preview_summary_lines: string[];
}

export interface BehaviorEventRow {
  id: string;
  conversation_id: string;
  candidate_id: string;
  intent: IntentKey;
  event_type: "impression" | "click" | "like" | "dislike";
  epoch: number;
  schema_version: number;
  created_at: string;
}

export interface ExportSnapshotRow {
  id: string;
  turn_id: string;
  source_message_id: string;
  schema_version: number;
  payload: string;
  hash: string;
  token_count: number;
}

export interface ExportPredictionRow {
  id: string;
  snapshot_id: string;
  schema_version: number;
  payload: string;
}

export interface ConversationExport {
  schema_version: number;
  conversation: ConversationSummary;
  turns: TurnResponse[];
  context_snapshots: ExportSnapshotRow[];
  intent_predictions: ExportPredictionRow[];
  behavior_events: BehaviorEventRow[];
  feedback_events: Array<{
    id: string;
    behavior_event_id: string;
    rating: number;
    created_at: string;
  }>;
}

export interface ApiErrorBody {
  error_code: string;
  message: string;
  correlation_id: string;
  timestamp: string;
}

/** Studio runtime observations, distinct from requested config. */
export type PerformanceProfileId = "fast" | "balanced" | "quality";
export type PerformancePatch = Pick<RuntimeConfigData, "N_GPU_LAYERS" | "N_CTX" | "MAX_CONTEXT_TOKENS" | "MAX_RESPONSE_TOKENS" | "MAX_PROMPT_TOKENS" | "MAX_SUGGESTION_TOKENS">;
export interface RuntimeProfile { id: PerformanceProfileId; patch: PerformancePatch }
export interface RunningModelObservation { name: string; size_bytes: number | null; vram_bytes: number | null; gpu_memory_pct: number | null; context_length: number | null }
export interface GpuObservation { name: string; total_mib: number; used_mib: number; free_mib: number; utilization_pct?:number|null }
export interface SampleSummary { n: number; median: number | null; p95: number | null }
export interface PerformanceGroup { config_id: string; provider: string; model: string; stage: string; calls: number; latency: SampleSummary; ttft: SampleSummary; decode: SampleSummary; queue_wait: SampleSummary; cache_hit_pct: SampleSummary; cached_tokens: SampleSummary; prefill: SampleSummary }
export interface RuntimePerformanceResponse {
  sampled_at: string;
  ollama_available: boolean;
  running: RunningModelObservation[];
  gpus: GpuObservation[] | null;
  profiles: RuntimeProfile[];
  active_profile: PerformanceProfileId | "custom";
  active_config_id: string;
  configured_vram_mib: number;
  groups: PerformanceGroup[];
  recorded_call_limit: number;
  scheduler: {active_sessions:number;waiting_sessions:number;exclusive_active:boolean;exclusive_waiting:number;max_active_sessions:number;max_pending:number};
  inference_queue: {active:number;waiting:number;concurrency:number;max_pending:number;completed:number;failed:number;rejected:number};
}

export type InferenceState = "queued" | "preparing" | "waiting_model" | "generating_answer" | "answer_committed" | "generating_suggestions" | "completed" | "cancelled" | "timed_out" | "failed" | "interrupted";
export interface InferenceStatus {
 conversation_id:string;request_key:string;state:InferenceState;answer_committed:boolean;turn_id:string|null;error_code:string|null;cancel_requested:boolean;updated_at:string;result?:TurnResponse;
}

export type RuntimeJobKind="chat"|"suggestion_execute"|"suggestion_refresh"|"image"|"speech";
export interface RuntimeJob {
 id:string;kind:RuntimeJobKind;conversation_id:string|null;request_key:string|null;turn_id:string|null;
 state:InferenceState;cancel_requested:boolean;error_code:string|null;created_at:string;updated_at:string;
}
export interface RuntimeJobEvent {id:number;job_id:string;state:InferenceState;cancel_requested:boolean;error_code:string|null;at:string}
export interface RuntimeResources {sampled_at:string;host_cpu_pct:number|null;host_ram_total_bytes:number;host_ram_free_bytes:number;node_rss_bytes:number;gpus:GpuObservation[]|null}
export interface RuntimeDiagnostics {
 sampled_at:string;registry_degraded:boolean;retention_terminal_jobs:number;jobs:RuntimeJob[];events:RuntimeJobEvent[];
 resources:RuntimeResources;queue:RuntimePerformanceResponse["inference_queue"];sessions:RuntimePerformanceResponse["scheduler"];
}
