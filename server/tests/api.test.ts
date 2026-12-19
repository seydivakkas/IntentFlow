import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { ChatMessage, GenerationResult, ModelAdapter } from "../src/llm/types.js";
import { buildDefaultRuntimeConfig, loadBaseSettings } from "../src/config.js";
import { blockedAttempts, installOfflineGuard, isLoopbackHost } from "../src/offline.js";
import { shouldAttachLocalTools } from "../src/acpqe/localTools.js";

const REPO_ROOT = path.resolve(__dirname, "..", "..");

function createTempWorkspace(): { dir: string; configPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "intentflow-node-test-"));
  fs.mkdirSync(path.join(dir, "memory", "migrations"), { recursive: true });
  fs.mkdirSync(path.join(dir, "local_data"), { recursive: true });
  fs.mkdirSync(path.join(dir, "models"), { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, "memory", "migrations", "001.sql"),
    path.join(dir, "memory", "migrations", "001.sql"),
  );
  const configPath = path.join(dir, "config.test.json");
  fs.copyFileSync(path.join(REPO_ROOT, "config.example.json"), configPath);
  return { dir, configPath };
}

function makeStubModel(configPath: string): ModelAdapter {
  const base = loadBaseSettings(configPath);
  const cfg = buildDefaultRuntimeConfig(base);
  let callNum = 0;

  return {
    isLoaded: true,
    loadError: null,
    loadMetrics: { provider: "ollama", model_architecture: "qwen3", parameter_size: "4B", quantization_level: "Q4_K_M" },
    settings: cfg,
    tokenize(text: string): number[] {
      if (!text) return [];
      const len = Math.max(1, Math.ceil(Buffer.byteLength(text, "utf8") / 3));
      return Array.from({ length: len }, (_, i) => i);
    },
    async generate(messages: ChatMessage[], purpose = "answer"): Promise<GenerationResult> {
      callNum += 1;
      const sys = messages[0]?.content ?? "";
      let text = "Yerel model yanıtı: $T(n) = O(n \\log n)$ ve `mergeSort(arr)` kullanır.";
      if (purpose === "suggestions" && sys.includes("mevcut ve sonraki muhtemel amacı")) {
        text = JSON.stringify({ current: "clarify", next_intent: "practice", confidence: 0.85 });
      } else if (purpose === "suggestions") {
        // Check if refresh needs fewer than 3 or distinct labels
        const countMatch = /TAM (\d+)/.exec(sys);
        const needed = countMatch ? Number(countMatch[1]) : 3;
        const pool = [
          { label: `Örnek ${callNum}: Merge sort algoritmasını adım adım çöz`, intent: "practice" },
          { label: `Örnek ${callNum}: Merge sort ile quicksort farklarını karşılaştır`, intent: "compare" },
          { label: `Örnek ${callNum}: Bellek karmaşıklığını özetle ve değerlendir`, intent: "summarize" },
          { label: `Örnek ${callNum}: Sınır durumları ve boş dizi senaryosu incele`, intent: "edge_cases" },
          { label: `Örnek ${callNum}: Kodu optimize etmek için teknik öneriler ver`, intent: "optimize" },
          { label: `Örnek ${callNum}: Birim test senaryolarını maddeler halinde yaz`, intent: "test_cases" },
        ];
        const filtered = pool.filter((item) => sys.includes(item.intent));
        text = JSON.stringify(filtered.slice(0, needed));
      }
      return {
        text,
        metrics: {
          provider: "ollama",
          model: "stub-qwen",
          finish_reason: "stop",
          latency_ms: 42.5,
          tokens_per_second_end_to_end: 65.4,
          prompt_tokens: 30,
          completion_tokens: 20,
          total_tokens: 50,
          peak_rss_bytes_sampled: 96 * 1024 * 1024,
        },
      };
    },
    close() {},
  };
}

const cleanupDirs: string[] = [];
afterEach(() => {
  while (cleanupDirs.length > 0) {
    const d = cleanupDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("Node.js Fastify /v1 API End-to-End, Security & Context Engineering", () => {
  const PORT = 3099;
  const localHeaders = {
    host: `127.0.0.1:${PORT}`,
    "x-intentflow-client": "local",
  };

  it("enforces local-only header & host guard (403 without x-intentflow-client)", async () => {
    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const { app } = await createApp({
      configPath: ws.configPath,
      port: PORT,
      modelOverride: makeStubModel(ws.configPath),
      skipAutoModel: true,
      skipOfflineGuard: true,
    });

    try {
      const blocked = await app.inject({
        method: "GET",
        url: "/v1/health",
        headers: { host: `127.0.0.1:${PORT}` },
      });
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json().error_code).toBe("LOCAL_CLIENT_REQUIRED");

      const ok = await app.inject({
        method: "GET",
        url: "/v1/health",
        headers: localHeaders,
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().system).toBe("ACPQE-2B");
      expect(ok.headers["cache-control"]).toBe("no-store");
    } finally {
      await app.close();
    }
  });

  it("executes full 8-step ACPQE cycle, preview, refresh with pin, fidelity inject, config update, feedback, export & delete", async () => {
    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const { app } = await createApp({
      configPath: ws.configPath,
      port: PORT,
      modelOverride: makeStubModel(ws.configPath),
      skipAutoModel: true,
      skipOfflineGuard: true,
    });

    try {
      // 1. Create conversation with consent=true
      const created = await app.inject({
        method: "POST",
        url: "/v1/conversations",
        headers: localHeaders,
        payload: { consent: true },
      });
      expect(created.statusCode).toBe(200);
      const cid = created.json().id as string;
      expect(cid).toMatch(/^[0-9a-f]{32}$/);

      // 2. Send user message (idempotent)
      const reqKey = crypto.randomUUID().replace(/-/g, "");
      const turn1 = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: "Sadece Türkçe anlat: Merge sort algoritması O(n log n) nasıl çalışır?",
          request_key: reqKey,
        },
      });
      expect(turn1.statusCode).toBe(200);
      const t1 = turn1.json();
      expect(t1.status).toBe("complete");
      expect(t1.suggestions).toHaveLength(3);
      expect(t1.messages).toHaveLength(2);

      // Idempotent retry returns same turn_id
      const turn1Replay = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: "Sadece Türkçe anlat: Merge sort algoritması O(n log n) nasıl çalışır?",
          request_key: reqKey,
        },
      });
      expect(turn1Replay.statusCode).toBe(200);
      expect(turn1Replay.json().turn_id).toBe(t1.turn_id);

      // 3. Pin first message & inject fidelity term
      const msgId = t1.messages[0].id as string;
      const pinRes = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages/${msgId}/pin`,
        headers: localHeaders,
        payload: { pinned: true },
      });
      expect(pinRes.statusCode).toBe(200);
      expect(pinRes.json().pinned_message_ids).toContain(msgId);

      const fidRes = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/fidelity/inject`,
        headers: localHeaders,
        payload: { term: "O(n log n)", action: "add" },
      });
      expect(fidRes.statusCode).toBe(200);
      expect(fidRes.json().injected_terms).toContain("O(n log n)");

      // 4. Context analysis reflects pin & fidelity term
      const analysisRes = await app.inject({
        method: "GET",
        url: `/v1/conversations/${cid}/context/analysis`,
        headers: localHeaders,
      });
      expect(analysisRes.statusCode).toBe(200);
      const analysis = analysisRes.json();
      expect(analysis.pinned_message_ids).toContain(msgId);
      expect(analysis.injected_terms).toContain("O(n log n)");
      expect(analysis.audit_rows.length).toBe(2);

      // 5. Preview suggestion includes KISITLAR & SADAKAT KALKANI
      const firstSuggId = t1.suggestions[0].id as string;
      const prevRes = await app.inject({
        method: "GET",
        url: `/v1/conversations/${cid}/suggestions/${firstSuggId}/preview`,
        headers: localHeaders,
      });
      expect(prevRes.statusCode).toBe(200);
      expect(prevRes.json().expanded_prompt.text).toContain("KISITLAR & SADAKAT KALKANI:");
      expect(prevRes.json().expanded_prompt.text).toContain("- O(n log n)");

      // 6. Refresh suggestions preserving pinned first card
      const refreshRes = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/turns/${t1.turn_id}/suggestions/refresh`,
        headers: localHeaders,
        payload: {
          pinned_ids: [firstSuggId],
          exclude_intents: [],
          exclude_labels: [],
          style: "Akademik",
        },
      });
      expect(refreshRes.statusCode).toBe(200);
      const refreshed = refreshRes.json();
      expect(refreshed.suggestions).toHaveLength(3);
      expect(refreshed.suggestions.some((s: { id: string }) => s.id === firstSuggId)).toBe(true);

      // 6b. Expand suggestion count from 3 -> 5 (preserving existing 3) and shrink 5 -> 2 instantaneously
      const expand5Res = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/turns/${t1.turn_id}/suggestions/refresh`,
        headers: localHeaders,
        payload: {
          pinned_ids: [firstSuggId],
          exclude_intents: [],
          exclude_labels: [],
          count: 5,
          preserve_existing: true,
        },
      });
      expect(expand5Res.statusCode).toBe(200);
      const expanded5 = expand5Res.json();
      expect(expanded5.suggestions).toHaveLength(5);
      expect(expanded5.suggestions.map((s: { rank: number }) => s.rank)).toEqual([1, 2, 3, 4, 5]);
      expect(expanded5.suggestions.some((s: { id: string }) => s.id === firstSuggId)).toBe(true);

      const shrink2Res = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/turns/${t1.turn_id}/suggestions/refresh`,
        headers: localHeaders,
        payload: {
          pinned_ids: [firstSuggId],
          exclude_intents: [],
          exclude_labels: [],
          count: 2,
          preserve_existing: true,
        },
      });
      expect(shrink2Res.statusCode).toBe(200);
      const shrunk2 = shrink2Res.json();
      expect(shrunk2.suggestions).toHaveLength(2);
      expect(shrunk2.suggestions.map((s: { rank: number }) => s.rank)).toEqual([1, 2]);
      expect(shrunk2.suggestions.some((s: { id: string }) => s.id === firstSuggId)).toBe(true);

      // Restore count to 3 before subsequent turn assertion
      const restore3Res = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/turns/${t1.turn_id}/suggestions/refresh`,
        headers: localHeaders,
        payload: {
          pinned_ids: [firstSuggId],
          exclude_intents: [],
          exclude_labels: [],
          count: 3,
          preserve_existing: true,
        },
      });
      expect(restore3Res.statusCode).toBe(200);
      expect(restore3Res.json().suggestions).toHaveLength(3);

      // 7. Submit feedback (+1)
      const fbRes = await app.inject({
        method: "POST",
        url: "/v1/feedback",
        headers: localHeaders,
        payload: { conversation_id: cid, suggestion_id: firstSuggId, rating: 1 },
      });
      expect(fbRes.statusCode).toBe(200);
      expect(fbRes.json().recorded).toBe(true);

      // Conflicting feedback returns 409
      const fbConflict = await app.inject({
        method: "POST",
        url: "/v1/feedback",
        headers: localHeaders,
        payload: { conversation_id: cid, suggestion_id: firstSuggId, rating: -1 },
      });
      expect(fbConflict.statusCode).toBe(409);

      // 8. Execute suggestion -> produces turn 2 with expanded_prompt
      const execKey = crypto.randomUUID().replace(/-/g, "");
      const execRes = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/suggestions/${firstSuggId}/execute`,
        headers: localHeaders,
        payload: { request_key: execKey },
      });
      expect(execRes.statusCode).toBe(200);
      expect(execRes.json().expanded_prompt).not.toBeNull();
      expect(execRes.json().suggestions).toHaveLength(3);

      // Executing stale suggestion from turn 1 returns 409
      const staleRes = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/suggestions/${firstSuggId}/execute`,
        headers: localHeaders,
        payload: { request_key: crypto.randomUUID().replace(/-/g, "") },
      });
      expect(staleRes.statusCode).toBe(409);
      expect(staleRes.json().error_code).toBe("STALE_SUGGESTION");

      // 9. Config update & validation (must preserve loaded model + load_metrics and allow subsequent turns)
      const cfgPatch = await app.inject({
        method: "PUT",
        url: "/v1/config",
        headers: localHeaders,
        payload: {
          context_strategy: "hierarchical_tree",
          compression_level: "extractive",
          budget_mode: "manual",
        },
      });
      expect(cfgPatch.statusCode).toBe(200);
      expect(cfgPatch.json().config.context_strategy).toBe("hierarchical_tree");
      expect(cfgPatch.json().config.model_loaded).toBe(true);

      // Concurrent turns after non-model PUT /v1/config both succeed via AsyncMutex
      const [cTurnA, cTurnB] = await Promise.all([
        app.inject({
          method: "POST",
          url: `/v1/conversations/${cid}/messages`,
          headers: localHeaders,
          payload: {
            query: "Eşzamanlı istek 1: zaman karmaşıklığını kısaca doğrula.",
            request_key: crypto.randomUUID().replace(/-/g, ""),
          },
        }),
        app.inject({
          method: "POST",
          url: `/v1/conversations/${cid}/messages`,
          headers: localHeaders,
          payload: {
            query: "Eşzamanlı istek 2: bellek kullanımını özetle.",
            request_key: crypto.randomUUID().replace(/-/g, ""),
          },
        }),
      ]);
      expect(cTurnA.statusCode).toBe(200);
      expect(cTurnB.statusCode).toBe(200);
      expect(cTurnA.json().status).toBe("complete");
      expect(cTurnB.json().status).toBe("complete");

      // Extra unknown field rejected with 422
      const badPatch = await app.inject({
        method: "PUT",
        url: "/v1/config",
        headers: localHeaders,
        payload: { unknown_field: 123 },
      });
      expect(badPatch.statusCode).toBe(422);

      // Malformed JSON rejected cleanly with 422 (never 500)
      const malformedRes = await app.inject({
        method: "POST",
        url: "/v1/conversations",
        headers: { ...localHeaders, "content-type": "application/json" },
        payload: "{not-valid-json",
      });
      expect(malformedRes.statusCode).toBe(422);
      expect(malformedRes.json().error_code).toBe("REQUEST_VALIDATION_FAILED");

      // 10. Export, reset learning, and delete conversation (including Content-Type: application/json with empty body)
      const expRes = await app.inject({
        method: "GET",
        url: `/v1/conversations/${cid}/export`,
        headers: localHeaders,
      });
      expect(expRes.statusCode).toBe(200);
      expect(expRes.json().turns).toHaveLength(4);
      expect(expRes.json().behavior_events.length).toBeGreaterThan(0);

      const resetRes = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/learning/reset`,
        headers: localHeaders,
        payload: { consent: false },
      });
      expect(resetRes.statusCode).toBe(200);
      expect(resetRes.json().learning_epoch).toBe(1);
      expect(resetRes.json().consent).toBe(false);

      const delRes = await app.inject({
        method: "DELETE",
        url: `/v1/conversations/${cid}`,
        headers: { ...localHeaders, "content-type": "application/json" },
      });
      expect(delRes.statusCode).toBe(200);
      expect(delRes.json().deleted).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("blocks non-loopback fetch, http.get, https.get, raw sockets, DNS lookup & WebSocket when offline guard is installed", async () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("example.com")).toBe(false);
    installOfflineGuard();

    const before = blockedAttempts();
    await expect(fetch("https://example.com/telemetry")).rejects.toThrow("EXTERNAL_NETWORK_BLOCKED");
    expect(() => http.get("http://example.com/")).toThrow("EXTERNAL_NETWORK_BLOCKED");
    expect(() => https.get("https://example.com/")).toThrow("EXTERNAL_NETWORK_BLOCKED");
    await expect(dns.promises.lookup("example.com")).rejects.toThrow("EXTERNAL_NETWORK_BLOCKED");
    expect(() => new WebSocket("wss://example.com/ws")).toThrow("EXTERNAL_NETWORK_BLOCKED");
    expect(() => {
      const sock = new net.Socket();
      // Test Node internal normalized array format: [options, cb]
      (sock.connect as (...a: unknown[]) => unknown)([{ host: "example.com", port: 80 }]);
    }).toThrow("EXTERNAL_NETWORK_BLOCKED");
    expect(blockedAttempts()).toBe(before + 6);
  });

  it("rejects >32k chars (no artificial 250k bypass), deterministically truncates over-N_CTX queries with metadata, and validates /v1/speech/transcribe", async () => {
    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const { app } = await createApp({
      configPath: ws.configPath,
      port: PORT,
      modelOverride: makeStubModel(ws.configPath),
      skipAutoModel: true,
      skipOfflineGuard: true,
    });
    try {
      const created = await app.inject({
        method: "POST",
        url: "/v1/conversations",
        headers: localHeaders,
        payload: { consent: false },
      });
      expect(created.statusCode).toBe(200);
      const cid = created.json().id as string;

      // > 32,000 chars is cleanly rejected (artificial 250k bypass removed)
      const tooLarge = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: "a".repeat(33_000),
          request_key: crypto.randomUUID().replace(/-/g, ""),
        },
      });
      expect(tooLarge.statusCode).toBe(422);
      expect(tooLarge.json().error_code).toBe("REQUEST_VALIDATION_FAILED");

      // 20,000 chars fits MAX_INPUT_CHARS (32k) but exceeds N_CTX (4096 tokens): deterministically truncated with explicit metadata
      const overCtxQuery = `F06.04 KPI raporu: ${"kelime ".repeat(2800)}`;
      const truncTurn = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: overCtxQuery,
          request_key: crypto.randomUUID().replace(/-/g, ""),
        },
      });
      expect(truncTurn.statusCode).toBe(200);
      const tBody = truncTurn.json();
      expect(tBody.status).toBe("complete");
      expect(tBody.truncation?.truncated).toBe(true);
      expect(tBody.truncation?.query_truncated).toBe(true);
      expect(tBody.truncation?.dropped_query_chars).toBeGreaterThan(0);

      // Invalid short speech payload is rejected cleanly with 422 REQUEST_VALIDATION_FAILED
      const badSpeech = await app.inject({
        method: "POST",
        url: "/v1/speech/transcribe",
        headers: localHeaders,
        payload: { audio_base64: "short" },
      });
      expect(badSpeech.statusCode).toBe(422);
      expect(badSpeech.json().error_code).toBe("REQUEST_VALIDATION_FAILED");
    } finally {
      await app.close();
    }
  });

  it("executes bounded local tool calling loop (ADR 0008) and persists tool_trace", async () => {
    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const baseStub = makeStubModel(ws.configPath);
    let sawToolResult = false;
    const toolStub: ModelAdapter = {
      ...baseStub,
      async generate(messages, purpose = "answer", opts) {
        if (purpose === "answer" && opts?.tools && !messages.some((m) => m.role === "tool")) {
          return {
            text: "",
            tool_calls: [{ function: { name: "evaluate_expression", arguments: { expression: "(10 + 5) * 4" } } }],
            metrics: {
              provider: "ollama",
              model: "stub-tools",
              prompt_tokens: 12,
              completion_tokens: 6,
              total_tokens: 18,
              latency_ms: 5,
              tokens_per_second_end_to_end: 100,
              finish_reason: "tool_calls",
            },
          };
        }
        const toolMsg = messages.find((m) => m.role === "tool");
        if (purpose === "answer" && toolMsg) {
          sawToolResult = toolMsg.content.includes("60");
          return {
            text: "Hesaplama aracı doğrulandı: (10 + 5) * 4 = 60.",
            metrics: {
              provider: "ollama",
              model: "stub-tools",
              prompt_tokens: 20,
              completion_tokens: 10,
              total_tokens: 30,
              latency_ms: 8,
              tokens_per_second_end_to_end: 100,
              finish_reason: "stop",
            },
          };
        }
        return baseStub.generate(messages, purpose, opts);
      },
    };

    const { app } = await createApp({
      configPath: ws.configPath,
      port: PORT,
      modelOverride: toolStub,
      skipAutoModel: true,
      skipOfflineGuard: true,
    });
    try {
      const created = await app.inject({
        method: "POST",
        url: "/v1/conversations",
        headers: localHeaders,
        payload: { consent: false },
      });
      const cid = created.json().id as string;

      const turn = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: "Sadece Türkçe anlat: (10 + 5) * 4 işlemini hesapla",
          request_key: crypto.randomUUID().replace(/-/g, ""),
        },
      });
      expect(turn.statusCode).toBe(200);
      const body = turn.json();
      expect(sawToolResult).toBe(true);
      expect(body.messages[1].content).toContain("60");
      const answerRun = body.model_runs.find((r: { stage: string }) => r.stage === "answer");
      expect(answerRun?.metadata?.tool_trace).toHaveLength(1);
      expect(answerRun?.metadata?.tool_trace?.[0]?.name).toBe("evaluate_expression");
    } finally {
      await app.close();
    }
  });

  it("applies lazy tool gating and streams token/answer/complete SSE events (unit/stub)", async () => {
    expect(shouldAttachLocalTools("Binary search nasıl çalışır?")).toBe(false);
    expect(shouldAttachLocalTools("Explain what a hash table is.")).toBe(false);
    expect(shouldAttachLocalTools("Şu anki bağlam doluluğu ve fidelity skoru nedir?")).toBe(true);
    expect(shouldAttachLocalTools("(10 + 5) * 4")).toBe(true);

    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const baseStub = makeStubModel(ws.configPath);
    const streamStub: ModelAdapter = {
      ...baseStub,
      async generate(messages, purpose = "answer", opts) {
        if (purpose === "answer" && opts?.onToken) {
          opts.onToken("Merhaba ");
          opts.onToken("dünya!");
        }
        return baseStub.generate(messages, purpose, opts);
      },
    };

    const { app } = await createApp({
      configPath: ws.configPath,
      port: PORT,
      modelOverride: streamStub,
      skipAutoModel: true,
      skipOfflineGuard: true,
    });
    try {
      const created = await app.inject({
        method: "POST",
        url: "/v1/conversations",
        headers: localHeaders,
        payload: { consent: false },
      });
      const cid = created.json().id as string;

      const sseRes = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages/stream`,
        headers: localHeaders,
        payload: {
          query: "Sadece Türkçe anlat: Binary search nedir?",
          request_key: crypto.randomUUID().replace(/-/g, ""),
        },
      });
      expect(sseRes.statusCode).toBe(200);
      expect(sseRes.headers["content-type"]).toContain("text/event-stream");
      const raw = sseRes.body;
      expect(raw).toContain("event: token");
      expect(raw).toContain("event: answer");
      expect(raw).toContain("event: complete");
      expect(raw.indexOf("event: token")).toBeLessThan(raw.indexOf("event: answer"));
      expect(raw.indexOf("event: answer")).toBeLessThan(raw.indexOf("event: complete"));
    } finally {
      await app.close();
    }
  });
});
