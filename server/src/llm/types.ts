import type { LoadMetrics, RuntimeConfigData } from "../../../shared/types.js";

export interface OllamaToolDef {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, { type: string; description: string; enum?: string[] }>;
      required?: string[];
    };
  };
}

export interface OllamaToolCall {
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

export interface ToolTraceEntry {
  name: string;
  arguments: Record<string, unknown>;
  result: unknown;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  images?: string[];
  tool_calls?: OllamaToolCall[];
  tool_name?: string;
}

export interface GenerationResult {
  text: string;
  metrics: Record<string, unknown>;
  tool_calls?: OllamaToolCall[];
}

export interface GenerateOptions {
  tools?: OllamaToolDef[];
  format?: Record<string, unknown> | "json";
  maxTokensOverride?: number;
  onToken?: (delta: string) => void;
}

export interface ModelAdapter {
  readonly isLoaded: boolean;
  loadError: string | null;
  loadMetrics: LoadMetrics | null;
  settings: RuntimeConfigData;
  tokenize(text: string, special?: boolean): number[];
  generate(
    messages: ChatMessage[],
    purpose?: "answer" | "suggestions" | "expanded_prompt",
    opts?: GenerateOptions,
  ): Promise<GenerationResult>;
  close(): void;
}
