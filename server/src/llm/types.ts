import type { LoadMetrics, RuntimeConfigData } from "../../../shared/types.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  images?: string[];
}

export interface GenerationResult {
  text: string;
  metrics: Record<string, unknown>;
}

export interface ModelAdapter {
  readonly isLoaded: boolean;
  loadError: string | null;
  loadMetrics: LoadMetrics | null;
  settings: RuntimeConfigData;
  tokenize(text: string, special?: boolean): number[];
  generate(messages: ChatMessage[], purpose?: "answer" | "suggestions" | "expanded_prompt", signal?: AbortSignal): Promise<GenerationResult>;
  /** Optional native incremental answer snapshots (not synthetic replay). */
  generateStreaming?(messages: ChatMessage[], purpose: "answer" | "expanded_prompt", onSnapshot: (text: string) => void, signal?: AbortSignal): Promise<GenerationResult>;
  close(): void;
}
