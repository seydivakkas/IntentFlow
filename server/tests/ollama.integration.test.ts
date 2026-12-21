/**
 * REAL Ollama integration tests (NO stubs, NO mocks).
 * Talks to live local Ollama on 127.0.0.1:11434 via createApp().
 * Run explicitly via: npm --prefix server run test:integration
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { listOllamaModels } from "../src/llm/ollama.js";

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const PORT = 18992;
const localHeaders = {
  host: `127.0.0.1:${PORT}`,
  "x-intentflow-client": "local",
};

const cleanupDirs: string[] = [];
afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createTempWorkspace(): { dir: string; configPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "intentflow-real-ollama-"));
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

describe("Real Local Ollama Integration (127.0.0.1:11434, NO mocks)", () => {
  it("handles a normal query end-to-end with truncated=false on real Ollama", async () => {
    const probe = await listOllamaModels(3000);
    expect(probe.available).toBe(true);
    expect(probe.models.length).toBeGreaterThan(0);
    const preferred = probe.models.find((m) => m.name === "qwen3.5:4b")?.name ?? probe.models[0].name;

    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const { app } = await createApp({
      configPath: ws.configPath,
      port: PORT,
      skipAutoModel: true,
      skipOfflineGuard: true,
    });
    try {
      const cfgRes = await app.inject({
        method: "PUT",
        url: "/v1/config",
        headers: localHeaders,
        payload: {
          MODEL_PROVIDER: "ollama",
          OLLAMA_MODEL: preferred,
          N_GPU_LAYERS: -1,
          N_CTX: 4096,
        },
      });
      expect(cfgRes.statusCode).toBe(200);
      expect(cfgRes.json().config.model_loaded).toBe(true);

      const created = await app.inject({
        method: "POST",
        url: "/v1/conversations",
        headers: localHeaders,
        payload: { consent: false },
      });
      expect(created.statusCode).toBe(200);
      const cid = created.json().id as string;

      const turn = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: "Binary search zaman karmaşıklığı nedir? Tek cümleyle yanıtla.",
          request_key: crypto.randomUUID().replace(/-/g, ""),
        },
      });
      expect(turn.statusCode).toBe(200);
      const body = turn.json();
      expect(body.status).toBe("complete");
      expect(body.truncation?.truncated).toBe(false);
      expect(body.truncation?.query_truncated).toBe(false);
      expect(body.messages[1].content.trim().length).toBeGreaterThan(10);
    } finally {
      await app.close();
    }
  }, 120_000);

  it("deterministically truncates an over-N_CTX current_query without crashing or letting Ollama silently drop tokens", async () => {
    const probe = await listOllamaModels(3000);
    expect(probe.available).toBe(true);
    const preferred = probe.models.find((m) => m.name === "qwen3.5:4b")?.name ?? probe.models[0].name;

    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const { app } = await createApp({
      configPath: ws.configPath,
      port: PORT,
      skipAutoModel: true,
      skipOfflineGuard: true,
    });
    try {
      const cfgRes = await app.inject({
        method: "PUT",
        url: "/v1/config",
        headers: localHeaders,
        payload: {
          MODEL_PROVIDER: "ollama",
          OLLAMA_MODEL: preferred,
          N_GPU_LAYERS: -1,
          N_CTX: 4096,
        },
      });
      expect(cfgRes.statusCode).toBe(200);

      const created = await app.inject({
        method: "POST",
        url: "/v1/conversations",
        headers: localHeaders,
        payload: { consent: false },
      });
      const cid = created.json().id as string;

      // ~20,000 chars (within 32,000 MAX_INPUT_CHARS, far above 4096-token N_CTX)
      const longBody = Array.from(
        { length: 400 },
        (_, i) => `Kayıt ${i + 1}: Yerel bağlam bütçesi doğrulama metni ve SQL indeks notu.`,
      ).join("\n");
      const longQuery = `Aşağıdaki uzun metnin konusunu tek cümlede özetle:\n${longBody}`;
      expect(longQuery.length).toBeGreaterThan(18_000);
      expect(longQuery.length).toBeLessThanOrEqual(32_000);

      const turn = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: longQuery,
          request_key: crypto.randomUUID().replace(/-/g, ""),
        },
      });
      expect(turn.statusCode).toBe(200);
      const body = turn.json();
      expect(body.truncation?.truncated).toBe(true);
      expect(body.truncation?.query_truncated).toBe(true);
      expect(body.truncation?.dropped_query_chars).toBeGreaterThan(5_000);
      expect(body.truncation?.kept_query_chars).toBeLessThan(longQuery.length);
      expect(body.messages[1].content.trim().length).toBeGreaterThan(5);

      const answerRun = body.model_runs.find((r: { stage: string }) => r.stage === "answer");
      expect(answerRun).toBeDefined();
      // Real Ollama prompt_eval_count must remain safely inside N_CTX=4096
      expect(Number(answerRun.metadata.prompt_tokens)).toBeLessThanOrEqual(4096);
    } finally {
      await app.close();
    }
  }, 120_000);

  it("tests real Ollama tool calling: positive (context/math query) and negative (plain query with lazy gating)", async () => {
    const probe = await listOllamaModels(3000);
    expect(probe.available).toBe(true);
    const preferred = probe.models.find((m) => m.name === "qwen3.5:4b")?.name ?? probe.models[0].name;

    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const { app } = await createApp({
      configPath: ws.configPath,
      port: PORT,
      skipAutoModel: true,
      skipOfflineGuard: true,
    });
    try {
      await app.inject({
        method: "PUT",
        url: "/v1/config",
        headers: localHeaders,
        payload: {
          MODEL_PROVIDER: "ollama",
          OLLAMA_MODEL: preferred,
          N_GPU_LAYERS: -1,
          N_CTX: 4096,
          tools_enabled: true,
        },
      });
      const created = await app.inject({
        method: "POST",
        url: "/v1/conversations",
        headers: localHeaders,
        payload: { consent: false },
      });
      const cid = created.json().id as string;

      // Negative scenario: plain technical question -> lazy gating must NOT attach tools / no tool_trace
      const negTurn = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: "Binary search algoritmasının temel fikrini tek cümleyle açıkla.",
          request_key: crypto.randomUUID().replace(/-/g, ""),
        },
      });
      expect(negTurn.statusCode).toBe(200);
      const negAnswerRun = negTurn.json().model_runs.find((r: { stage: string }) => r.stage === "answer");
      expect(negAnswerRun?.metadata?.tool_trace).toBeUndefined();

      // Positive scenario: explicit math tool request -> real Ollama invokes evaluate_expression and produces 3084
      const posTurn = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: "(1024 * 3) + sqrt(144) işlemini evaluate_expression aracını kullanarak hesapla.",
          request_key: crypto.randomUUID().replace(/-/g, ""),
        },
      });
      expect(posTurn.statusCode).toBe(200);
      const posBody = posTurn.json();
      const posAnswerRun = posBody.model_runs.find((r: { stage: string }) => r.stage === "answer");
      const trace = posAnswerRun?.metadata?.tool_trace as Array<{ name: string; result: unknown }> | undefined;
      expect(Array.isArray(trace) && trace.length > 0).toBe(true);
      expect(trace!.some((t) => t.name === "evaluate_expression")).toBe(true);
      expect(posBody.messages[posBody.messages.length - 1].content).toContain("3084");
    } finally {
      await app.close();
    }
  }, 120_000);
});
