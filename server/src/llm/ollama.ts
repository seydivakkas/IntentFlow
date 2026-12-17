/**
 * Local loopback-only Ollama adapter (127.0.0.1:11434). Never contacts external networks.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { LoadMetrics, LocalModelItem, RuntimeConfigData } from "../../../shared/types.js";
import { FoundationError } from "../acpqe/contracts.js";
import { computeConfigHash } from "../config.js";
import { blockedAttempts } from "../offline.js";
import type { ChatMessage, GenerationResult, ModelAdapter } from "./types.js";
import { OllamaNdjson } from "./ollamaStream.js";
import { outputBudget } from "./performanceProfiles.js";
import { parseRunningModels } from "./runtimeTelemetry.js";
import { cacheMetrics } from "./prefixCache.js";
import { abortCode, checkAbort } from "./inferenceLifecycle.js";

export const OLLAMA_HOST = "127.0.0.1";
export const OLLAMA_PORT = 11434;
const THINK_BLOCK_RE = /<think>[\s\S]*?<\/think>\s*/gi;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

function ollamaRequest(
  method: "GET" | "POST",
  reqPath: string,
  body?: Record<string, unknown>,
  timeoutMs = 300_000,
  onSnapshot?: (text: string) => void,
  signal?:AbortSignal,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if(signal?.aborted){reject(new FoundationError(abortCode(signal)));return;}
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const headers: Record<string, string | number> = {
      "Content-Type": "application/json",
    };
    if (payload) {
      headers["Content-Length"] = payload.byteLength;
    }

    const req = http.request(
      {
        hostname: OLLAMA_HOST,
        port: OLLAMA_PORT,
        path: reqPath,
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        res.on("error", () => reject(new FoundationError("OLLAMA_UNAVAILABLE")));
        res.on("aborted", () => reject(new FoundationError("OLLAMA_STREAM_INCOMPLETE")));
        if (onSnapshot && (res.statusCode ?? 500) < 400) {
          const parser = new OllamaNdjson(onSnapshot);
          res.on("data", (chunk: Buffer) => {
            try { parser.push(chunk); } catch (err) { reject(err); req.destroy(); }
          });
          res.on("end", () => {
            try { resolve(parser.finish()); } catch (err) { reject(err); }
          });
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > MAX_RESPONSE_BYTES) {
            req.destroy();
            reject(new FoundationError("OLLAMA_RESPONSE_TOO_LARGE"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let data: unknown = {};
          if (raw) {
            try {
              data = JSON.parse(raw);
            } catch {
              reject(new FoundationError("OLLAMA_UNAVAILABLE"));
              return;
            }
          }
          if ((res.statusCode ?? 500) >= 400) {
            reject(new FoundationError("OLLAMA_API_ERROR"));
            return;
          }
          resolve(data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {});
        });
      },
    );

    const deadline=setTimeout(()=>{reject(new FoundationError("INFERENCE_TIMEOUT"));req.destroy();},timeoutMs);deadline.unref();
    const onAbort=()=>{reject(new FoundationError(abortCode(signal!)));req.destroy();};
    signal?.addEventListener("abort",onAbort,{once:true});
    req.once("close",()=>{clearTimeout(deadline);signal?.removeEventListener("abort",onAbort);});
    req.on("timeout",()=>{reject(new FoundationError("INFERENCE_TIMEOUT"));req.destroy();});
    req.on("error", () => {
      reject(new FoundationError("OLLAMA_UNAVAILABLE"));
    });
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

export async function listOllamaModels(
  timeoutMs = 3000,
): Promise<{ available: boolean; models: LocalModelItem[] }> {
  try {
    const data = await ollamaRequest("GET", "/api/tags", undefined, timeoutMs);
    const rawModels = Array.isArray(data.models) ? data.models : [];
    const models: LocalModelItem[] = [];
    for (const item of rawModels) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const name = String(rec.name ?? "").trim();
      if (!name) continue;
      const details = (rec.details && typeof rec.details === "object" ? rec.details : {}) as Record<string, unknown>;
      models.push({
        provider: "ollama",
        name,
        path: `ollama://${name}`,
        size_bytes: typeof rec.size === "number" ? rec.size : null,
        modified_at: String(rec.modified_at ?? "").slice(0, 19),
        family: String(details.family ?? ""),
        parameter_size: String(details.parameter_size ?? ""),
        quantization_level: String(details.quantization_level ?? ""),
        active: false,
      });
    }
    return { available: true, models };
  } catch {
    return { available: false, models: [] };
  }
}

export async function runningOllamaModels() {
  try {
    const data = await ollamaRequest("GET", "/api/ps", undefined, 2000);
    if (!Array.isArray(data.models)) return {available:false, models:[]};
    return {available:true,models:parseRunningModels(data)};
  } catch { return {available:false,models:[]}; }
}

export function fallbackTokenize(text: string): number[] {
  const byteLen = Buffer.byteLength(String(text ?? ""), "utf8");
  if (byteLen === 0) return [];
  const count = Math.max(1, Math.floor((byteLen + 2) / 3));
  return Array.from({ length: count }, (_, i) => i);
}

export class OllamaModel implements ModelAdapter {
  public readonly modelName: string;
  public settings: RuntimeConfigData;
  private loaded = false;
  public loadError: string | null = null;
  public loadMetrics: LoadMetrics | null = null;

  constructor(modelName: string, settings: RuntimeConfigData) {
    this.modelName = modelName;
    this.settings = settings;
  }

  public get isLoaded(): boolean {
    return this.loaded;
  }

  public async verify(): Promise<boolean> {
    const { available, models } = await listOllamaModels(3000);
    if (!available) {
      this.loaded = false;
      this.loadError = "OLLAMA_UNAVAILABLE";
      return false;
    }
    const matched = models.find((m) => m.name === this.modelName);
    if (!matched) {
      this.loaded = false;
      this.loadError = "OLLAMA_MODEL_NOT_FOUND";
      return false;
    }
    this.loaded = true;
    this.loadError = null;
    this.loadMetrics = {
      provider: "ollama",
      model_architecture: matched.family || "",
      parameter_size: matched.parameter_size || "",
      quantization_level: matched.quantization_level || "",
      size_bytes: matched.size_bytes ?? null,
    };
    return true;
  }

  public tokenize(text: string): number[] {
    return fallbackTokenize(text);
  }

  public generate(messages:ChatMessage[],purpose:"answer"|"suggestions"|"expanded_prompt"="answer",signal?:AbortSignal):Promise<GenerationResult>{return this.generateInternal(messages,purpose,undefined,signal);}
  private async generateInternal(messages:ChatMessage[],purpose:"answer"|"suggestions"|"expanded_prompt",onSnapshot?:(text:string)=>void,signal?:AbortSignal):Promise<GenerationResult>{
    checkAbort(signal);
    if (!this.loaded && !(await this.verify())) {
      throw new FoundationError(this.loadError ?? "MODEL_NOT_LOADED");
    }
    checkAbort(signal);
    const beforeBlocked = blockedAttempts();
    const rssBefore = process.memoryUsage().rss;
    const start = performance.now();

    const budget = outputBudget(this.settings, purpose, messages, (s) => this.tokenize(s));
    const limit = Math.floor(budget.limit);

    const options: Record<string, number> = {
      temperature:
        purpose === "suggestions"
          ? Math.min(Number(this.settings.TEMPERATURE), 0.3)
          : Number(this.settings.TEMPERATURE),
      top_p: Number(this.settings.TOP_P),
      seed: Math.floor(this.settings.SEED),
      num_ctx: Math.floor(this.settings.N_CTX),
      num_predict: limit,
      num_thread: Math.floor(this.settings.N_THREADS),
    };
    const ngl = Math.floor(this.settings.N_GPU_LAYERS);
    if (ngl >= 0) {
      options.num_gpu = ngl;
    }

    const formattedMessages = messages.map((m) => {
      if (m.images && m.images.length > 0) {
        const cleanImages = m.images
          .map((img) => img.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "").trim())
          .filter(Boolean);
        return cleanImages.length > 0 ? { role: m.role, content: m.content, images: cleanImages } : { role: m.role, content: m.content };
      }
      return { role: m.role, content: m.content };
    });

    const body = {
      model: this.modelName,
      messages: formattedMessages,
      stream: Boolean(onSnapshot),
      ...(purpose === "suggestions" && (messages[0]?.content.startsWith("follow_up.v1\n") || messages[0]?.content.startsWith("follow_up.v2\n")) ? { format: "json" } : {}),
      keep_alive: "30m",
      think: false,
      options,
    };

    let ttft: number | null = null;
    const data = await ollamaRequest("POST", "/api/chat", body, 300_000, onSnapshot ? (text) => {
      if (text && ttft === null) ttft = Number((performance.now() - start).toFixed(3));
      onSnapshot(text);
    } : undefined, signal);
    checkAbort(signal);
    const elapsedMs = performance.now() - start;
    const rssAfter = process.memoryUsage().rss;
    const peakRss = Math.max(rssBefore, rssAfter);

    const msgObj = (data.message && typeof data.message === "object" ? data.message : {}) as Record<string, unknown>;
    const rawContent = String(msgObj.content ?? "");
    const text = rawContent.replace(THINK_BLOCK_RE, "").trim();
    if (!text) {
      throw new FoundationError("INVALID_MODEL_OUTPUT");
    }

    const promptTokens =
      typeof data.prompt_eval_count === "number" && data.prompt_eval_count > 0
        ? Math.floor(data.prompt_eval_count)
        : this.tokenize(JSON.stringify(messages)).length;
    const completionTokens =
      typeof data.eval_count === "number" && data.eval_count > 0
        ? Math.floor(data.eval_count)
        : this.tokenize(text).length;

    const doneReason = String(data.done_reason ?? "stop");
    const finishReason = doneReason === "stop" ? "stop" : doneReason;
    const tps = Number((completionTokens / Math.max(elapsedMs / 1000, 1e-9)).toFixed(3));

    const loadNs = data.load_duration;
    if (typeof loadNs === "number" && loadNs > 0 && this.loadMetrics) {
      this.loadMetrics.cold_start_ms = Number((loadNs / 1e6).toFixed(3));
    }

    const blockedDelta = blockedAttempts() - beforeBlocked;
    if (blockedDelta > 0) {
      throw new FoundationError("EXTERNAL_NETWORK_ATTEMPT");
    }

    const durationMs = (value: unknown): number | null =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 ? Number((value / 1e6).toFixed(3)) : null;
    const decodeMs = durationMs(data.eval_duration);
    const metrics: Record<string, unknown> = {
      provider: "ollama",
      ...cacheMetrics(data),
      model: this.modelName,
      config_hash: computeConfigHash(this.settings),
      seed: Math.floor(this.settings.SEED),
      temperature: Number(this.settings.TEMPERATURE),
      top_p: Number(this.settings.TOP_P),
      max_tokens: limit,
      estimated_input_tokens_profile: budget.estimated,
      offload_policy: ngl < 0 ? "ollama_auto" : ngl === 0 ? "cpu_requested" : "manual_layers_requested",
      purpose,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      latency_ms: Number(elapsedMs.toFixed(3)),
      first_visible_token_ms: ttft,
      streamed: Boolean(onSnapshot),
      tokens_per_second_end_to_end: tps,
      ollama_total_ms: durationMs(data.total_duration),
      ollama_load_ms: durationMs(data.load_duration),
      ollama_prefill_ms: durationMs(data.prompt_eval_duration),
      ollama_decode_ms: decodeMs,
      ollama_decode_tokens_per_second: decodeMs !== null && decodeMs > 0 && typeof data.eval_count === "number"
        ? Number((data.eval_count / (decodeMs / 1000)).toFixed(3)) : null,
      requested_num_gpu: options.num_gpu ?? null,
      requested_num_ctx: options.num_ctx,
      requested_keep_alive: body.keep_alive,
      finish_reason: finishReason,
      peak_rss_bytes_sampled: peakRss,
      blocked_network_attempts: blockedDelta,
    };

    return { text, metrics };
  }

  public generateStreaming(messages: ChatMessage[], purpose: "answer" | "expanded_prompt", onSnapshot: (text: string) => void, signal?:AbortSignal): Promise<GenerationResult> {
    return this.generateInternal(messages, purpose, onSnapshot, signal);
  }

  public close(): void {
    this.loaded = false;
  }
}

const IMAGE_MODEL_RE = /(flux|z-image|sdxl|stable-diffusion|imagen|diffusion)/i;

export async function generateOllamaImage(
  prompt: string,
  signal?:AbortSignal,
): Promise<{ image_base64: string; model: string }> {
  const { available, models } = await listOllamaModels(3000);
  if (!available) {
    throw new FoundationError("OLLAMA_UNAVAILABLE");
  }
  const imgModel = models.find((m) => IMAGE_MODEL_RE.test(m.name));
  if (!imgModel) {
    throw new FoundationError("IMAGE_GEN_MODEL_NOT_INSTALLED");
  }
  const data = await ollamaRequest(
    "POST",
    "/api/generate",
    { model: imgModel.name, prompt: prompt.trim(), stream: false },
    300_000, undefined, signal,
  );
  const rawImg =
    typeof data.image === "string" && data.image.trim()
      ? data.image.trim()
      : Array.isArray(data.images) && typeof data.images[0] === "string"
        ? data.images[0].trim()
        : "";
  if (!rawImg) {
    throw new FoundationError("IMAGE_GEN_EMPTY_OUTPUT");
  }
  return { image_base64: rawImg, model: imgModel.name };
}

const execFileAsync = promisify(execFile);

async function detectLocalWhisperBin(): Promise<"whisper" | "whisper-cli" | null> {
  const probe = process.platform === "win32" ? "where.exe" : "which";
  for (const bin of ["whisper", "whisper-cli"] as const) {
    try {
      await execFileAsync(probe, [bin], { timeout: 2000 });
      return bin;
    } catch {
      // continue checking next binary
    }
  }
  return null;
}

export async function getLocalSpeechStatus(): Promise<{ available: boolean; engine: string | null }> {
  const bin = await detectLocalWhisperBin();
  return { available: Boolean(bin), engine: bin };
}

export async function transcribeLocalAudio(
  audioBase64: string,
  signal?:AbortSignal,
): Promise<{ text: string; model: string }> {
  const cleanB64 = String(audioBase64 ?? "")
    .replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, "")
    .trim();
  if (!cleanB64) {
    throw new FoundationError("INVALID_AUDIO_DATA");
  }
  const bin = await detectLocalWhisperBin();
  if (!bin) {
    throw new FoundationError("LOCAL_STT_NOT_INSTALLED");
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "intentflow-stt-"));
  const wavPath = path.join(tmpDir, "input.wav");
  try {
    fs.writeFileSync(wavPath, Buffer.from(cleanB64, "base64"));
    const args =
      bin === "whisper"
        ? [wavPath, "--language", "tr", "--output_format", "txt", "--output_dir", tmpDir, "--fp16", "False"]
        : ["-f", wavPath, "-l", "tr", "-otxt", "-of", path.join(tmpDir, "input")];
    checkAbort(signal);
    await execFileAsync(bin, args, { timeout: 90_000, signal });
    const txtPath = path.join(tmpDir, "input.txt");
    const text = fs.existsSync(txtPath) ? fs.readFileSync(txtPath, "utf8").trim() : "";
    return { text, model: bin };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
