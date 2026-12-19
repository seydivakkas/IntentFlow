import type {
  ApiErrorBody,
  ConfigUpdateResult,
  ConfigView,
  ContextAnalysisResponse,
  ConversationDetail,
  ConversationExport,
  ConversationSummary,
  HealthResponse,
  ModelsRegistryResponse,
  PreviewResponse,
  TruncationInfo,
  TurnResponse,
} from "@shared/types";

export class LocalApiError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, status: number) {
    super(code);
    this.name = "LocalApiError";
    this.code = code;
    this.status = status;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {
    "x-intentflow-client": "local",
  };
  let payload: string | undefined;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: payload });
  } catch {
    throw new LocalApiError("LOCAL_API_UNREACHABLE", 0);
  }
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    const errBody = parsed as Partial<ApiErrorBody> | null;
    throw new LocalApiError(errBody?.error_code ?? `HTTP_${res.status}`, res.status);
  }
  return parsed as T;
}

export function newRequestKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface StreamTurnHandlers {
  onToken?: (delta: string) => void;
  onAnswer?: (payload: {
    turn_id: string;
    user_text: string;
    assistant_text: string;
    metrics: Record<string, unknown>;
    truncation?: TruncationInfo;
  }) => void;
  onComplete?: (turn: TurnResponse) => void;
}

async function streamTurn(path: string, body: unknown, handlers: StreamTurnHandlers): Promise<TurnResponse | null> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: {
        "x-intentflow-client": "local",
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new LocalApiError("LOCAL_API_UNREACHABLE", 0);
  }

  if (!res.ok) {
    const text = await res.text();
    let code = `HTTP_${res.status}`;
    try {
      const parsed = JSON.parse(text) as Partial<ApiErrorBody>;
      if (parsed?.error_code) code = parsed.error_code;
    } catch {
      // ignore non-JSON error body
    }
    throw new LocalApiError(code, res.status);
  }

  if (!res.body) {
    throw new LocalApiError("STREAM_UNAVAILABLE", 0);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let completed: TurnResponse | null = null;

  const dispatchBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    let payload: unknown;
    try {
      payload = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }
    if (eventName === "token" && payload && typeof payload === "object") {
      const delta = String((payload as { delta?: unknown }).delta ?? "");
      if (delta) handlers.onToken?.(delta);
    } else if (eventName === "answer" && payload && typeof payload === "object") {
      handlers.onAnswer?.(
        payload as {
          turn_id: string;
          user_text: string;
          assistant_text: string;
          metrics: Record<string, unknown>;
          truncation?: TruncationInfo;
        },
      );
    } else if (eventName === "complete" && payload && typeof payload === "object") {
      completed = payload as TurnResponse;
      handlers.onComplete?.(completed);
    } else if (eventName === "error" && payload && typeof payload === "object") {
      const code = String((payload as { error_code?: unknown }).error_code ?? "LOCAL_PIPELINE_ERROR");
      throw new LocalApiError(code, 400);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep = buffer.indexOf("\n\n");
    while (sep !== -1) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      if (block.trim()) dispatchBlock(block);
      sep = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) dispatchBlock(buffer);
  return completed;
}

export const api = {
  health: () => request<HealthResponse>("GET", "/v1/health"),
  config: () => request<ConfigView>("GET", "/v1/config"),
  updateConfig: (patch: Record<string, unknown>) => request<ConfigUpdateResult>("PUT", "/v1/config", patch),
  models: () => request<ModelsRegistryResponse>("GET", "/v1/models"),
  listConversations: () => request<ConversationSummary[]>("GET", "/v1/conversations"),
  createConversation: (consent: boolean) =>
    request<{ id: string; consent: boolean; schema_version: number }>("POST", "/v1/conversations", { consent }),
  getConversation: (cid: string) => request<ConversationDetail>("GET", `/v1/conversations/${cid}`),
  sendMessage: (cid: string, query: string, request_key: string, images?: string[]) =>
    request<TurnResponse>(
      "POST",
      `/v1/conversations/${cid}/messages`,
      images && images.length > 0 ? { query, request_key, images } : { query, request_key },
    ),
  sendMessageStream: (
    cid: string,
    query: string,
    request_key: string,
    handlers: StreamTurnHandlers,
    images?: string[],
  ) =>
    streamTurn(
      `/v1/conversations/${cid}/messages/stream`,
      images && images.length > 0 ? { query, request_key, images } : { query, request_key },
      handlers,
    ),
  generateImage: (prompt: string) =>
    request<{ image_base64: string; model: string }>("POST", "/v1/images/generate", { prompt }),
  speechStatus: () => request<{ available: boolean; engine: string | null }>("GET", "/v1/speech/status"),
  transcribeAudio: (audio_base64: string) =>
    request<{ text: string; model: string }>("POST", "/v1/speech/transcribe", { audio_base64 }),
  executeSuggestion: (cid: string, sid: string, request_key: string) =>
    request<TurnResponse>("POST", `/v1/conversations/${cid}/suggestions/${sid}/execute`, { request_key }),
  executeSuggestionStream: (cid: string, sid: string, request_key: string, handlers: StreamTurnHandlers) =>
    streamTurn(`/v1/conversations/${cid}/suggestions/${sid}/execute/stream`, { request_key }, handlers),
  previewSuggestion: (cid: string, sid: string) =>
    request<PreviewResponse>("GET", `/v1/conversations/${cid}/suggestions/${sid}/preview`),
  refreshSuggestions: (
    cid: string,
    tid: string,
    body: {
      pinned_ids: string[];
      exclude_intents: string[];
      exclude_labels: string[];
      style?: string;
      count?: number;
      preserve_existing?: boolean;
    },
  ) => request<TurnResponse>("POST", `/v1/conversations/${cid}/turns/${tid}/suggestions/refresh`, body),
  pinMessage: (cid: string, mid: string, pinned: boolean) =>
    request<{ conversation_id: string; pinned_message_ids: string[] }>(
      "POST",
      `/v1/conversations/${cid}/messages/${mid}/pin`,
      { pinned },
    ),
  fidelityInject: (cid: string, term: string, action: "add" | "remove") =>
    request<{ conversation_id: string; injected_terms: string[] }>(
      "POST",
      `/v1/conversations/${cid}/fidelity/inject`,
      { term, action },
    ),
  contextAnalysis: (cid: string) =>
    request<ContextAnalysisResponse>("GET", `/v1/conversations/${cid}/context/analysis`),
  feedback: (conversation_id: string, suggestion_id: string, rating: 1 | -1) =>
    request<{ recorded: boolean; already_recorded: boolean }>("POST", "/v1/feedback", {
      conversation_id,
      suggestion_id,
      rating,
    }),
  resetLearning: (cid: string, consent: boolean | null) =>
    request<{ learning_epoch: number; consent: boolean; prior_events_archived: boolean }>(
      "POST",
      `/v1/conversations/${cid}/learning/reset`,
      { consent },
    ),
  exportConversation: (cid: string) => request<ConversationExport>("GET", `/v1/conversations/${cid}/export`),
  deleteConversation: (cid: string) => request<{ deleted: boolean }>("DELETE", `/v1/conversations/${cid}`),
};
