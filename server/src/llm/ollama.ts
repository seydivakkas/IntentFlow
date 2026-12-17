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
import type { ChatMessage, GenerationResult, ModelAdapter, OllamaToolCall, OllamaToolDef } from "./types.js";

export const OLLAMA_HOST = "127.0.0.1";
export const OLLAMA_PORT = 11434;
const THINK_BLOCK_RE = /<think>[\s\S]*?<\/think>\s*/gi;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const modelCapsCache = new Map<string, string[]>();

async function getModelCapabilities(modelName: string): Promise<string[]> {
  const cached = modelCapsCache.get(modelName);
  if (cached) return cached;
  try {
    const info = await ollamaRequest("POST", "/api/show", { model: modelName }, 4000);
    const caps = Array.isArray(info.capabilities)
      ? info.capabilities.map((c) => String(c).toLowerCase())
      : [];
    modelCapsCache.set(modelName, caps);
    return caps;
  } catch {
    return [];
  }
}

function ollamaRequest(
  method: "GET" | "POST",
  reqPath: string,
  body?: Record<string, unknown>,
  timeoutMs = 300_000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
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
            const errMsg =
              data && typeof data === "object" && !Array.isArray(data)
                ? String((data as Record<string, unknown>).error ?? "")
                : "";
            if (/image input is not supported|mmproj|does not support vision/i.test(errMsg)) {
              reject(new FoundationError("VISION_NOT_SUPPORTED_BY_MODEL"));
              return;
            }
            reject(new FoundationError("OLLAMA_API_ERROR"));
            return;
          }
          resolve(data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {});
        });
      },
    );

    req.on("timeout", () => {
      req.destroy();
      reject(new FoundationError("OLLAMA_UNAVAILABLE"));
    });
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

  public async generate(
    messages: ChatMessage[],
    purpose: "answer" | "suggestions" | "expanded_prompt" = "answer",
    opts?: { tools?: OllamaToolDef[] },
  ): Promise<GenerationResult> {
    if (!this.loaded && !(await this.verify())) {
      throw new FoundationError(this.loadError ?? "MODEL_NOT_LOADED");
    }
    const beforeBlocked = blockedAttempts();
    const rssBefore = process.memoryUsage().rss;
    const start = performance.now();

    const limit =
      purpose === "suggestions"
        ? Math.floor(this.settings.MAX_SUGGESTION_TOKENS)
        : Math.floor(this.settings.MAX_RESPONSE_TOKENS);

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
      const msgOut: Record<string, unknown> = {
        role: m.role,
        content: m.content,
      };
      if (m.images && m.images.length > 0) {
        const cleanImages = m.images
          .map((img) => img.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "").trim())
          .filter(Boolean);
        if (cleanImages.length > 0) {
          msgOut.images = cleanImages;
        }
      }
      if (m.tool_calls && m.tool_calls.length > 0) {
        msgOut.tool_calls = m.tool_calls;
      }
      if (m.tool_name) {
        msgOut.tool_name = m.tool_name;
      }
      return msgOut;
    });

    const hasImages = formattedMessages.some(
      (m) => "images" in m && Array.isArray(m.images) && m.images.length > 0,
    );
    const wantsTools =
      (purpose === "answer" || purpose === "expanded_prompt") &&
      Array.isArray(opts?.tools) &&
      opts.tools.length > 0;

    let caps: string[] = [];
    if (hasImages || wantsTools) {
      caps = await getModelCapabilities(this.modelName);
    }
    if (hasImages && caps.length > 0 && !caps.includes("vision")) {
      throw new FoundationError("VISION_NOT_SUPPORTED_BY_MODEL");
    }

    const body: Record<string, unknown> = {
      model: this.modelName,
      messages: formattedMessages,
      stream: false,
      think: false,
      options,
    };
    if (wantsTools && (caps.length === 0 || caps.includes("tools"))) {
      body.tools = opts!.tools;
    }

    const data = await ollamaRequest("POST", "/api/chat", body, 300_000);
    const elapsedMs = performance.now() - start;
    const rssAfter = process.memoryUsage().rss;
    const peakRss = Math.max(rssBefore, rssAfter);

    const msgObj = (data.message && typeof data.message === "object" ? data.message : {}) as Record<string, unknown>;
    const rawContent = String(msgObj.content ?? "");
    const text = rawContent.replace(THINK_BLOCK_RE, "").trim();

    const parsedToolCalls: OllamaToolCall[] = [];
    if (Array.isArray(msgObj.tool_calls)) {
      for (const tc of msgObj.tool_calls) {
        if (!tc || typeof tc !== "object") continue;
        const fn = (tc as Record<string, unknown>).function;
        if (!fn || typeof fn !== "object") continue;
        const fnRec = fn as Record<string, unknown>;
        const name = String(fnRec.name ?? "").trim();
        if (!name) continue;
        let args: Record<string, unknown> = {};
        if (fnRec.arguments && typeof fnRec.arguments === "object" && !Array.isArray(fnRec.arguments)) {
          args = fnRec.arguments as Record<string, unknown>;
        } else if (typeof fnRec.arguments === "string") {
          try {
            const p = JSON.parse(fnRec.arguments);
            if (p && typeof p === "object" && !Array.isArray(p)) args = p as Record<string, unknown>;
          } catch {
            args = {};
          }
        }
        parsedToolCalls.push({ function: { name, arguments: args } });
      }
    }

    if (!text && parsedToolCalls.length === 0) {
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

    const metrics: Record<string, unknown> = {
      provider: "ollama",
      model: this.modelName,
      config_hash: computeConfigHash(this.settings),
      seed: Math.floor(this.settings.SEED),
      temperature: Number(this.settings.TEMPERATURE),
      top_p: Number(this.settings.TOP_P),
      max_tokens: limit,
      purpose,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      latency_ms: Number(elapsedMs.toFixed(3)),
      tokens_per_second_end_to_end: tps,
      finish_reason: finishReason,
      peak_rss_bytes_sampled: peakRss,
      blocked_network_attempts: blockedDelta,
    };

    return {
      text,
      metrics,
      ...(parsedToolCalls.length > 0 ? { tool_calls: parsedToolCalls } : {}),
    };
  }

  public close(): void {
    this.loaded = false;
  }
}

const IMAGE_MODEL_RE = /(flux|z-image|sdxl|stable-diffusion|imagen|diffusion)/i;

export async function generateOllamaImage(
  prompt: string,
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
    300_000,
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
    await execFileAsync(bin, args, { timeout: 90_000 });
    const txtPath = path.join(tmpDir, "input.txt");
    const text = fs.existsSync(txtPath) ? fs.readFileSync(txtPath, "utf8").trim() : "";
    return { text, model: bin };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
