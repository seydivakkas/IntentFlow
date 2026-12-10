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
  RuntimePerformanceResponse,
  PreviewResponse,
  TurnResponse,
  InferenceStatus,
  RuntimeDiagnostics,
  RuntimeJob,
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

export type TurnProgress = { event: "answer_snapshot" | "answer_ready"; text: string };

async function streamRequest(path: string, body: unknown, onProgress: (progress: TurnProgress) => void): Promise<TurnResponse> {
  let response: Response;
  try {
    response = await fetch(path, { method: "POST", headers: {
      "x-intentflow-client": "local", "Content-Type": "application/json", Accept: "text/event-stream",
    }, body: JSON.stringify(body) });
  } catch { throw new LocalApiError("LOCAL_API_UNREACHABLE", 0); }
  if (!response.ok) {
    const error = await response.json().catch(() => null) as Partial<ApiErrorBody> | null;
    throw new LocalApiError(error?.error_code ?? "HTTP_" + response.status, response.status);
  }
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) throw new LocalApiError("STREAM_PROTOCOL_ERROR", 0);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      total += value?.byteLength ?? 0;
      if (total > 64 * 1024 * 1024) throw new LocalApiError("STREAM_RESPONSE_TOO_LARGE", 0);
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = frame.split("\n").find((line) => line.startsWith("event: "))?.slice(7);
        const data = frame.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
        if (!event || data === undefined) continue;
        const payload = JSON.parse(data);
        if (event === "error") throw new LocalApiError(payload.error_code ?? "LOCAL_PIPELINE_ERROR", 0);
        if (event === "done") return payload as TurnResponse;
        if ((event === "answer_snapshot" || event === "answer_ready") && typeof payload.text === "string") {
          onProgress({ event, text: payload.text });
        }
      }
      if (done) throw new LocalApiError("STREAM_INCOMPLETE", 0);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

const terminalStates = new Set(["completed","cancelled","timed_out","failed","interrupted"]);
async function recoverStream(cid:string,key:string,original:unknown):Promise<TurnResponse>{
  // Read-only reconnection: never resend the POST or start a second inference.
  for(let attempt=0;attempt<150;attempt++){
    let status:InferenceStatus|undefined;
    try{status=await request<InferenceStatus>("GET",`/v1/conversations/${cid}/inference/${key}`);}
    catch(err){
      if(err instanceof LocalApiError&&err.status!==0&&err.status!==404)throw err;
      if(err instanceof LocalApiError&&err.status===404&&attempt>=2)throw original;
    }
    if(status&&terminalStates.has(status.state)){
      if(status.result)return status.result;
      throw new LocalApiError(status.error_code??"INFERENCE_INTERRUPTED",400);
    }
    await new Promise(resolve=>setTimeout(resolve,2000));
  }
  throw original;
}
function resumableStream(cid:string,key:string,path:string,body:unknown,onProgress:(progress:TurnProgress)=>void){
  return streamRequest(path,body,onProgress).catch(err=>{
    if(err instanceof LocalApiError&&err.code!=="STREAM_INCOMPLETE"&&err.code!=="LOCAL_API_UNREACHABLE"&&err.code!=="STREAM_PROTOCOL_ERROR")throw err;
    return recoverStream(cid,key,err);
  });
}

export function newRequestKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const api = {
  health: () => request<HealthResponse>("GET", "/v1/health"),
  config: () => request<ConfigView>("GET", "/v1/config"),
  updateConfig: (patch: Record<string, unknown>) => request<ConfigUpdateResult>("PUT", "/v1/config", patch),
  models: () => request<ModelsRegistryResponse>("GET", "/v1/models"),
  runtimePerformance: () => request<RuntimePerformanceResponse>("GET", "/v1/runtime/performance"),
  diagnostics:()=>request<RuntimeDiagnostics>("GET","/v1/runtime/diagnostics"),
  cancelJob:(id:string)=>request<RuntimeJob>("POST",`/v1/runtime/jobs/${id}/cancel`,{}),
  exportDiagnostics:async(format:"json"|"csv")=>{
    const res=await fetch(`/v1/runtime/diagnostics/export/${format}`,{headers:{"x-intentflow-client":"local"}});
    if(!res.ok)throw new LocalApiError("DIAGNOSTICS_EXPORT_FAILED",res.status);
    const url=URL.createObjectURL(await res.blob());
    const a=document.createElement("a");a.href=url;a.download="intentflow-diagnostics."+format;
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  },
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
  inferenceStatus:(cid:string,key:string)=>request<InferenceStatus>("GET",`/v1/conversations/${cid}/inference/${key}`),
  cancelInference:(cid:string,key:string)=>request<InferenceStatus>("POST",`/v1/conversations/${cid}/inference/${key}/cancel`,{}),
  sendMessageStreaming: (cid: string, query: string, request_key: string, images: string[] | undefined, onProgress: (progress: TurnProgress) => void) =>
    resumableStream(cid,request_key,`/v1/conversations/${cid}/messages/stream`, { query, request_key, ...(images?.length ? { images } : {}) }, onProgress),
  executeSuggestionStreaming: (cid: string, sid: string, request_key: string, onProgress: (progress: TurnProgress) => void) =>
    resumableStream(cid,request_key,`/v1/conversations/${cid}/suggestions/${sid}/execute/stream`, { request_key }, onProgress),
  generateImage: (prompt: string) =>
    request<{ image_base64: string; model: string }>("POST", "/v1/images/generate", { prompt }),
  speechStatus: () => request<{ available: boolean; engine: string | null }>("GET", "/v1/speech/status"),
  transcribeAudio: (audio_base64: string) =>
    request<{ text: string; model: string }>("POST", "/v1/speech/transcribe", { audio_base64 }),
  executeSuggestion: (cid: string, sid: string, request_key: string) =>
    request<TurnResponse>("POST", `/v1/conversations/${cid}/suggestions/${sid}/execute`, { request_key }),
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
