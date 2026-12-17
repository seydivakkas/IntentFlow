/**
 * Fastify local-only HTTP server with strict loopback guard, Zod schema validation,
 * consistent error DTOs, and static SPA serving for the React Studio frontend.
 */
import crypto from "node:crypto";
import { PassThrough } from "node:stream";
import fs from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { FoundationError, PipelineError } from "./acpqe/contracts.js";
import { buildDefaultRuntimeConfig, loadBaseSettings } from "./config.js";
import { Database } from "./db.js";
import { LocalGgufModel } from "./llm/gguf.js";
import { generateOllamaImage, getLocalSpeechStatus, transcribeLocalAudio } from "./llm/ollama.js";
import type { ModelAdapter } from "./llm/types.js";
import { installOfflineGuard } from "./offline.js";
import { Service } from "./service.js";
import { diagnosticCsv } from "./llm/jobRegistry.js";

const HEX32 = /^[0-9a-f]{32}$/;

const CreateSchema = z
  .object({
    consent: z.boolean().default(false),
  })
  .strict();

const MAX_HTTP_BODY_BYTES = 16 * 1024 * 1024;
const MAX_USER_QUERY_CHARS = 250_000;

const MessageSchema = z
  .object({
    query: z.string().min(1).max(MAX_USER_QUERY_CHARS),
    request_key: z.string().regex(HEX32),
    images: z.array(z.string().max(8_000_000)).max(3).optional(),
  })
  .strict();

const ImageGenSchema = z
  .object({
    prompt: z.string().min(1).max(4000),
  })
  .strict();

const SpeechTranscribeSchema = z
  .object({
    audio_base64: z.string().min(64).max(12_000_000),
  })
  .strict();

const ExecuteSchema = z
  .object({
    request_key: z.string().regex(HEX32),
  })
  .strict();

const FeedbackSchema = z
  .object({
    conversation_id: z.string().regex(HEX32),
    suggestion_id: z.string().regex(HEX32),
    rating: z.number().int().min(-1).max(1),
  })
  .strict();

const LearningSchema = z
  .object({
    consent: z.boolean().nullable().optional(),
  })
  .strict();

const RankingWeightsSchema = z
  .object({
    relevance: z.number().min(0),
    intent_affinity: z.number().min(0),
    learned: z.number().min(0),
    novelty: z.number().min(0),
  })
  .strict();

const ConfigPatchSchema = z
  .object({
    MODEL_PROVIDER: z.string().nullable().optional(),
    OLLAMA_MODEL: z.string().nullable().optional(),
    NUM_SUGGESTIONS: z.number().int().min(1).max(5).nullable().optional(),
    suggestion_style: z.string().nullable().optional(),
    output_format: z.string().nullable().optional(),
    MODEL_PATH: z.string().nullable().optional(),
    TEMPERATURE: z.number().min(0).max(2).nullable().optional(),
    TOP_P: z.number().min(0.05).max(1).nullable().optional(),
    SEED: z.number().int().min(0).max(2147483647).nullable().optional(),
    N_CTX: z.number().int().min(256).max(32768).nullable().optional(),
    N_THREADS: z.number().int().min(1).max(64).nullable().optional(),
    N_GPU_LAYERS: z.number().int().min(-1).max(256).nullable().optional(),
    MAX_CONTEXT_TOKENS: z.number().int().min(1).nullable().optional(),
    MAX_RESPONSE_TOKENS: z.number().int().min(1).nullable().optional(),
    MAX_PROMPT_TOKENS: z.number().int().min(1).nullable().optional(),
    MAX_SUGGESTION_TOKENS: z.number().int().min(1).nullable().optional(),
    MAX_INPUT_CHARS: z.number().int().min(1).nullable().optional(),
    intent_threshold: z.number().min(0).max(1).nullable().optional(),
    min_observations: z.number().int().min(1).max(20).nullable().optional(),
    smoothing: z.number().int().min(1).max(20).nullable().optional(),
    ranking_weights: RankingWeightsSchema.nullable().optional(),
    context_strategy: z.string().nullable().optional(),
    sliding_window_turns: z.number().int().min(1).max(20).nullable().optional(),
    compression_level: z.string().nullable().optional(),
    compression_threshold_pct: z.number().int().min(30).max(95).nullable().optional(),
    lock_formulas: z.boolean().nullable().optional(),
    lock_code: z.boolean().nullable().optional(),
    lock_pinned: z.boolean().nullable().optional(),
    budget_mode: z.string().nullable().optional(),
  })
  .strict();

const PinMessageSchema = z
  .object({
    pinned: z.boolean(),
  })
  .strict();

const FidelityInjectSchema = z
  .object({
    term: z.string().min(1).max(200),
    action: z.enum(["add", "remove"]),
  })
  .strict();

const RefreshSuggestionsSchema = z
  .object({
    pinned_ids: z.array(z.string()).max(5).default([]),
    exclude_intents: z.array(z.string()).max(24).default([]),
    exclude_labels: z.array(z.string()).max(24).default([]),
    style: z.string().nullable().optional(),
    count: z.number().int().min(1).max(5).nullable().optional(),
    preserve_existing: z.boolean().optional(),
  })
  .strict();

function makeErrorBody(code: string, correlationId: string): Record<string, string> {
  return {
    error_code: code,
    message: code,
    correlation_id: correlationId,
    timestamp: new Date().toISOString(),
  };
}

function sendError(reply: FastifyReply, status: number, code: string, correlationId: string): FastifyReply {
  return reply.code(status).send(makeErrorBody(code, correlationId));
}

function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const res = schema.safeParse(raw);
  if (!res.success) {
    throw new ValidationFailure();
  }
  return res.data;
}

class ValidationFailure extends Error {
  constructor() {
    super("REQUEST_VALIDATION_FAILED");
  }
}

export interface CreateAppOptions {
  configPath: string;
  port?: number;
  modelOverride?: ModelAdapter;
  skipAutoModel?: boolean;
  skipOfflineGuard?: boolean;
  webDistDir?: string;
}

const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export async function createApp(opts: CreateAppOptions): Promise<{ app: FastifyInstance; service: Service; port: number }> {
  const settings = loadBaseSettings(opts.configPath);
  const root = path.dirname(path.resolve(opts.configPath));
  const port = opts.port ?? settings.BIND_PORT;

  if (!opts.skipOfflineGuard) {
    installOfflineGuard();
  }

  const db = new Database(root, settings);
  const initialCfg = buildDefaultRuntimeConfig(settings);
  const initialModel = opts.modelOverride ?? new LocalGgufModel(root, initialCfg);
  const service = new Service(db, initialModel, settings, root);

  if (!opts.skipAutoModel && !opts.modelOverride) {
    await service.initRuntimeModel();
  }

  const app = Fastify({
    logger: false,
    bodyLimit: MAX_HTTP_BODY_BYTES,
    trustProxy: false,
  });

  const allowedHosts = new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
    "127.0.0.1:5173",
    "localhost:5173",
    "127.0.0.1:4173",
    "localhost:4173",
  ]);
  const allowedOrigins = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
    "http://localhost:4173",
  ]);

  // Allow empty JSON body on bodyless requests (e.g. DELETE with Content-Type: application/json)
  // and map malformed JSON cleanly to 422 REQUEST_VALIDATION_FAILED instead of 500.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const raw = typeof body === "string" ? body : "";
    if (!raw.trim()) {
      done(null, undefined);
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch {
      done(new ValidationFailure(), undefined);
    }
  });

  app.addHook("onRequest", async (req: FastifyRequest, reply: FastifyReply) => {
    const corr = crypto.randomUUID().replace(/-/g, "");
    (req as FastifyRequest & { correlationId: string }).correlationId = corr;

    const ip = req.ip;
    const host = req.headers.host ?? "";
    const origin = req.headers.origin;
    const isApi = req.url.startsWith("/v1/");

    if (!LOOPBACK_IPS.has(ip) || !allowedHosts.has(host)) {
      return sendError(reply, 403, "LOCAL_CLIENT_REQUIRED", corr);
    }

    if (isApi) {
      if (req.headers["x-intentflow-client"] !== "local") {
        return sendError(reply, 403, "LOCAL_CLIENT_REQUIRED", corr);
      }
      if (origin !== undefined && !allowedOrigins.has(origin)) {
        return sendError(reply, 403, "LOCAL_CLIENT_REQUIRED", corr);
      }
      const cl = req.headers["content-length"];
      if ((req.method === "POST" || req.method === "PUT" || req.method === "DELETE") && cl !== undefined) {
        if (!/^\d+$/.test(cl) || Number(cl) > MAX_HTTP_BODY_BYTES) {
          return sendError(reply, 413, "INVALID_REQUEST_SIZE", corr);
        }
      }
    }
  });

  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    if (req.url.startsWith("/v1/")) {
      reply.header("Cache-Control", "no-store");
    } else {
      // Strict offline CSP: no external scripts, styles, fonts, or network connections
      reply.header(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'",
      );
    }
    return payload;
  });

  app.setErrorHandler((err, req, reply) => {
    const corr = (req as FastifyRequest & { correlationId?: string }).correlationId ?? crypto.randomUUID().replace(/-/g, "");
    const fastifyErr = err as { statusCode?: number; code?: string };
    if (
      err instanceof ValidationFailure ||
      fastifyErr.code === "FST_ERR_CTP_INVALID_JSON_BODY" ||
      fastifyErr.code === "FST_ERR_CTP_EMPTY_JSON_BODY"
    ) {
      return sendError(reply, 422, "REQUEST_VALIDATION_FAILED", corr);
    }
    if (fastifyErr.statusCode === 413 || fastifyErr.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      return sendError(reply, 413, "INVALID_REQUEST_SIZE", corr);
    }
    if (fastifyErr.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
      return sendError(reply, 415, "UNSUPPORTED_MEDIA_TYPE", corr);
    }
    if (err instanceof PipelineError || err instanceof FoundationError) {
      let code = err.message;
      if (!code || !/^[A-Z0-9_]+$/.test(code)) {
        code = "LOCAL_PIPELINE_ERROR";
      }
      const status = ["SESSION_QUEUE_FULL","INFERENCE_QUEUE_FULL","SERVER_SHUTTING_DOWN","OLLAMA_UNAVAILABLE"].includes(code) ? 503 : code==="INFERENCE_TIMEOUT" ? 504 : code.endsWith("NOT_FOUND")
        ? 404
        : code === "STALE_SUGGESTION" || code === "IDEMPOTENCY_KEY_CONFLICT" || code === "FEEDBACK_ALREADY_RECORDED"
          ? 409
          : 400;
      return sendError(reply, status, code, corr);
    }
    if (
      fastifyErr.code === "ERR_SQLITE_ERROR" ||
      (err instanceof Error && err.message.toLowerCase().includes("sqlite"))
    ) {
      return sendError(reply, 503, "LOCAL_DATABASE_ERROR", corr);
    }
    return sendError(reply, 500, "LOCAL_INTERNAL_ERROR", corr);
  });

  // --- /v1 API routes (100% parity with backend/main.py) ---

  app.get("/v1/health", async () => {
    const cfgView = service.getConfig();
    return {
      status: "ready",
      system: "ACPQE-2B",
      model: cfgView.MODEL_VERSION,
      config_hash: cfgView.config_hash,
      real_acceptance: "pending_local_evidence",
      runtime: service.runtimeStats(),
    };
  });

  app.get("/v1/models", async () => service.listLocalModels());
  app.get("/v1/runtime/performance", async () => service.runtimePerformance());
  app.get("/v1/runtime/diagnostics",async()=>service.diagnostics());
  app.post<{Params:{id:string}}>("/v1/runtime/jobs/:id/cancel",async req=>{if(!HEX32.test(req.params.id))throw new PipelineError("INVALID_INFERENCE_KEY");return service.cancelJob(req.params.id);});
  app.get<{Params:{format:string}}>("/v1/runtime/diagnostics/export/:format",async(req,reply)=>{
    const format=req.params.format;if(format!=="json"&&format!=="csv")throw new PipelineError("INVALID_EXPORT_FORMAT");
    const data=await service.diagnostics();
    reply.header("Content-Disposition",`attachment; filename="intentflow-diagnostics.${format}"`);
    if(format==="csv")return reply.type("text/csv; charset=utf-8").send(diagnosticCsv(data.events));
    return reply.type("application/json").send(data);
  });

  app.get<{Params:{cid:string;key:string}}>("/v1/conversations/:cid/inference/:key",async req=>{
    if(!HEX32.test(req.params.cid)||!HEX32.test(req.params.key))throw new PipelineError("INVALID_INFERENCE_KEY");return service.inferenceStatus(req.params.cid,req.params.key);
  });
  app.post<{Params:{cid:string;key:string}}>("/v1/conversations/:cid/inference/:key/cancel",async req=>{
    if(!HEX32.test(req.params.cid)||!HEX32.test(req.params.key))throw new PipelineError("INVALID_INFERENCE_KEY");return service.cancelInference(req.params.cid,req.params.key);
  });
  app.get("/v1/config", async () => service.getConfig());

  app.put("/v1/config", async (req) => {
    const body = parseBody(ConfigPatchSchema, req.body);
    return service.updateConfig(body as Record<string, unknown>);
  });

  app.get("/v1/conversations", async () => service.listConversations());

  app.post("/v1/conversations", async (req) => {
    const body = parseBody(CreateSchema, req.body);
    return service.create(body.consent ?? false);
  });

  app.get<{ Params: { cid: string } }>("/v1/conversations/:cid", async (req) => {
    return service.get(req.params.cid);
  });

  app.post<{ Params: { cid: string } }>("/v1/conversations/:cid/messages", async (req) => {
    const body = parseBody(MessageSchema, req.body);
    return service.turn(req.params.cid, body.request_key, { query: body.query, images: body.images });
  });

  function streamTurn(reply: FastifyReply, cid: string, key: string, input: { query?: string; suggestionId?: string; images?: string[] }): FastifyReply {
    const stream = new PassThrough();
    const emit = (event: string, data: unknown) => {
      if (stream.destroyed || stream.writableEnded) return;
      // A disconnected/slow consumer must not hold the inference mutex.
      if (stream.writableLength > 1024 * 1024) { stream.destroy(); return; }
      stream.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
    };
    const heartbeat = setInterval(() => {
      if (!stream.destroyed && !stream.writableEnded) {
        if (stream.writableLength > 1024 * 1024) stream.destroy();
        else stream.write(": heartbeat\n\n");
      }
    }, 15000);
    heartbeat.unref();
    stream.once("close", () => clearInterval(heartbeat));
    reply.header("Content-Type", "text/event-stream; charset=utf-8").header("Cache-Control", "no-store").header("X-Accel-Buffering", "no");
    reply.send(stream);
    emit("start", {});
    void service.turn(cid, key, input, {
      onSnapshot: (text) => emit("answer_snapshot", { text }),
      onAnswerReady: (text) => emit("answer_ready", { text }),
    }).then((turn) => emit("done", turn)).catch((err: unknown) => {
      const code = (err instanceof PipelineError || err instanceof FoundationError) && /^[A-Z0-9_]+$/.test(err.message)
        ? err.message : "LOCAL_PIPELINE_ERROR";
      emit("error", { error_code: code });
    }).finally(() => { clearInterval(heartbeat); if (!stream.destroyed) stream.end(); });
    return reply;
  }

  app.post<{ Params: { cid: string } }>("/v1/conversations/:cid/messages/stream", async (req, reply) => {
    const body = parseBody(MessageSchema, req.body);
    return streamTurn(reply, req.params.cid, body.request_key, { query: body.query, images: body.images });
  });

  app.post<{ Params: { cid: string; sid: string } }>("/v1/conversations/:cid/suggestions/:sid/execute/stream", async (req, reply) => {
    const body = parseBody(ExecuteSchema, req.body);
    return streamTurn(reply, req.params.cid, body.request_key, { suggestionId: req.params.sid });
  });

  app.post("/v1/images/generate", async (req) => {
    const body = parseBody(ImageGenSchema, req.body);
    return service.runAuxiliary("image",signal => generateOllamaImage(body.prompt,signal));
  });

  app.get("/v1/speech/status", async () => getLocalSpeechStatus());

  app.post("/v1/speech/transcribe", async (req) => {
    const body = parseBody(SpeechTranscribeSchema, req.body);
    return service.runAuxiliary("speech",signal => transcribeLocalAudio(body.audio_base64,signal));
  });

  app.post<{ Params: { cid: string; sid: string } }>(
    "/v1/conversations/:cid/suggestions/:sid/execute",
    async (req) => {
      const body = parseBody(ExecuteSchema, req.body);
      return service.turn(req.params.cid, body.request_key, { suggestionId: req.params.sid });
    },
  );

  app.get<{ Params: { cid: string; sid: string } }>(
    "/v1/conversations/:cid/suggestions/:sid/preview",
    async (req) => {
      return service.previewSuggestion(req.params.cid, req.params.sid);
    },
  );

  app.post<{ Params: { cid: string; mid: string } }>("/v1/conversations/:cid/messages/:mid/pin", async (req) => {
    const body = parseBody(PinMessageSchema, req.body);
    return service.setMessagePin(req.params.cid, req.params.mid, body.pinned);
  });

  app.post<{ Params: { cid: string } }>("/v1/conversations/:cid/fidelity/inject", async (req) => {
    const body = parseBody(FidelityInjectSchema, req.body);
    return service.updateFidelityInject(req.params.cid, body.term, body.action);
  });

  app.get<{ Params: { cid: string } }>("/v1/conversations/:cid/context/analysis", async (req) => {
    return service.contextAnalysis(req.params.cid);
  });

  app.post<{ Params: { cid: string; tid: string } }>(
    "/v1/conversations/:cid/turns/:tid/suggestions/refresh",
    async (req) => {
      const body = parseBody(RefreshSuggestionsSchema, req.body);
      return service.refreshSuggestions(req.params.cid, req.params.tid, {
        pinnedIds: body.pinned_ids,
        excludeIntents: body.exclude_intents,
        excludeLabels: body.exclude_labels,
        style: body.style ?? undefined,
        count: body.count ?? undefined,
        preserveExisting: body.preserve_existing ?? false,
      });
    },
  );

  app.post("/v1/feedback", async (req) => {
    const body = parseBody(FeedbackSchema, req.body);
    if (body.rating !== -1 && body.rating !== 1) {
      throw new PipelineError("INVALID_FEEDBACK_RATING");
    }
    return service.feedback(body.conversation_id, body.suggestion_id, body.rating);
  });

  app.post<{ Params: { cid: string } }>("/v1/conversations/:cid/learning/reset", async (req) => {
    const body = parseBody(LearningSchema, req.body);
    return service.reset(req.params.cid, body.consent);
  });

  app.get<{ Params: { cid: string } }>("/v1/conversations/:cid/export", async (req) => {
    return service.exportConversation(req.params.cid);
  });

  app.delete<{ Params: { cid: string } }>("/v1/conversations/:cid", async (req) => {
    return service.deleteConversation(req.params.cid);
  });

  // Serve built React SPA if present
  const webDist = opts.webDistDir ?? path.resolve(root, "web", "dist");
  if (fs.existsSync(path.join(webDist, "index.html"))) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: "/",
      decorateReply: true,
    });
    app.setNotFoundHandler((req, reply) => {
      const corr = (req as FastifyRequest & { correlationId?: string }).correlationId ?? crypto.randomUUID().replace(/-/g, "");
      if (req.url.startsWith("/v1/")) {
        return sendError(reply, 404, "ENDPOINT_NOT_FOUND", corr);
      }
      return reply.sendFile("index.html");
    });
  }

  app.addHook("preClose", async () => {service.beginShutdown();});
  app.addHook("onClose", async () => {await service.shutdown();});

  return { app, service, port };
}
