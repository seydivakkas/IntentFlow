import crypto from "node:crypto";
import {JobRegistry} from "../src/llm/jobRegistry.js";
import {digest,canonicalJson} from "../src/acpqe/contracts.js";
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
        const candidates = filtered.slice(0, needed);
        text = JSON.stringify((sys.startsWith("follow_up.v1\n") || sys.startsWith("follow_up.v2\n")) ? { intent: { current: "clarify", next_intent: "practice", confidence: 0.85 }, candidates } : candidates);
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

  it("allows independent session mutations during inference and isolates prompts and config barriers", async () => {
    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const model = makeStubModel(ws.configPath);
    const originalGenerate = model.generate.bind(model);
    let entered!: () => void, release!: () => void;
    const firstEntered = new Promise<void>(r => { entered = r; });
    const firstRelease = new Promise<void>(r => { release = r; });
    const calls: {purpose:string; messages:ChatMessage[]}[] = [];
    let active = 0, peak = 0;
    model.generate = async (messages, purpose = "answer") => {
      active++; peak = Math.max(peak, active);
      calls.push({purpose, messages:structuredClone(messages)});
      try {
        if (calls.length === 1) { entered(); await firstRelease; }
        return await originalGenerate(messages, purpose);
      } finally { active--; }
    };
    const {app,service} = await createApp({configPath:ws.configPath,port:PORT,modelOverride:model,skipAutoModel:true,skipOfflineGuard:true});
    try {
      const a=(await service.create(false)).id, b=(await service.create(false)).id;
      const qa="Merge sort algoritması nasıl çalışır? OTURUM_ALFA";
      const qb="Merge sort algoritması nedir? OTURUM_BETA";
      const key=()=>crypto.randomUUID().replace(/-/g,"");
      const first=service.turn(a,key(),{query:qa});
      await firstEntered;
      // Unlike the original global mutex, a different session can mutate SQLite now.
      const independent=await service.reset(b,true);
      expect(independent.learning_epoch).toBe(1);
      const second=service.turn(b,key(),{query:qb});
      const before=service.getConfig().config_hash;
      const patch=service.updateConfig({suggestion_style:"Akademik"});
      expect(service.getConfig().config_hash).toBe(before);
      release();
      const [ta,tb,updated]=await Promise.all([first,second,patch]);
      expect(peak).toBe(1);
      expect(ta.status).toBe("complete");expect(tb.status).toBe("complete");
      expect(ta.suggestion_preferences?.style).toBe("Dengeli");
      expect(tb.suggestion_preferences?.style).toBe("Dengeli");
      expect(updated.config.suggestion_style).toBe("Akademik");
      expect(ta.messages.map(m=>m.content).join(" ")).not.toContain("OTURUM_BETA");
      expect(tb.messages.map(m=>m.content).join(" ")).not.toContain("OTURUM_ALFA");
      for(const c of calls){
        const text=c.messages.map(m=>m.content).join(" ");
        expect(text.includes("OTURUM_ALFA")&&text.includes("OTURUM_BETA")).toBe(false);
      }
      expect(ta.model_runs.every(r=>typeof r.metadata.inference_queue_wait_ms==="number")).toBe(true);
      await expect(service.feedback(b,ta.suggestions[0].id,1)).rejects.toThrow("SUGGESTION_NOT_FOUND");
      await service.deleteConversation(a);
      expect(service.get(b).latest?.turn_id).toBe(tb.turn_id);
    } finally { release(); await app.close(); }
  });

  it("persists a cancelled auxiliary job, exports redacted events and recovers its registry on restart",async()=>{
    const ws=createTempWorkspace();cleanupDirs.push(ws.dir);
    const opts={configPath:ws.configPath,port:PORT,modelOverride:makeStubModel(ws.configPath),skipAutoModel:true,skipOfflineGuard:true};
    const first=await createApp(opts);
    let entered!:()=>void;const started=new Promise<void>(r=>{entered=r;});
    let id="";
    try{
      const task=first.service.runAuxiliary("speech",async signal=>{entered();await new Promise<void>((_,reject)=>{if(signal.aborted)reject(signal.reason);else signal.addEventListener("abort",()=>reject(signal.reason),{once:true});});return "never";});
      const failure=expect(task).rejects.toThrow("INFERENCE_CANCELLED");await started;
      const view=await first.app.inject({method:"GET",url:"/v1/runtime/diagnostics",headers:localHeaders});
      expect(view.statusCode).toBe(200);const job=view.json().jobs.find((j:{kind:string})=>j.kind==="speech");id=job.id;
      expect(job.state).toBe("generating_answer");expect(view.body).not.toContain("input_hash");
      const stopped=await first.app.inject({method:"POST",url:`/v1/runtime/jobs/${id}/cancel`,headers:localHeaders,payload:{}});
      expect(stopped.statusCode).toBe(200);await failure;
      const csv=await first.app.inject({method:"GET",url:"/v1/runtime/diagnostics/export/csv",headers:localHeaders});
      expect(csv.statusCode).toBe(200);expect(csv.body).toContain("INFERENCE_CANCELLED");
      expect(csv.body).not.toContain("input_hash");
    }finally{await first.app.close();}
    const second=await createApp({...opts,modelOverride:makeStubModel(ws.configPath)});
    try{const data=await second.service.diagnostics();expect(data.jobs.find(j=>j.id===id)?.state).toBe("cancelled");expect(data.events.some(e=>e.job_id===id&&e.state==="cancelled")).toBe(true);}
    finally{await second.app.close();}
  });

  it("cancels queued image and active refresh, keeps earlier suggestions, and guards JSON export",async()=>{
    const ws=createTempWorkspace();cleanupDirs.push(ws.dir);
    const model=makeStubModel(ws.configPath);const original=model.generate.bind(model);
    let block=false;let entered!:()=>void;const started=new Promise<void>(r=>{entered=r;});
    model.generate=async(messages,purpose,signal)=>{
      if(block&&purpose==="suggestions"){entered();await new Promise<void>((_,reject)=>{if(signal?.aborted)reject(signal.reason);else signal?.addEventListener("abort",()=>reject(signal.reason),{once:true});});}
      return original(messages,purpose);
    };
    const {app,service}=await createApp({configPath:ws.configPath,port:PORT,modelOverride:model,skipAutoModel:true,skipOfflineGuard:true});
    try{
      const cid=(await service.create(false)).id,key=crypto.randomUUID().replace(/-/g,"");
      const query="Merge sort algoritması nasıl çalışır? PRIVATE_TEST_MARKER_772";
      const turn=await service.turn(cid,key,{query});
      expect(turn.status).toBe("complete");
      block=true;
      const refresh=service.refreshSuggestions(cid,turn.turn_id);
      const refreshFailure=expect(refresh).rejects.toThrow("INFERENCE_CANCELLED");
      await started;
      let ran=false;
      const image=service.runAuxiliary("image",async()=>{ran=true;return "image";});
      const imageFailure=expect(image).rejects.toThrow("INFERENCE_CANCELLED");
      await new Promise(r=>setImmediate(r));
      const diagnostics=await service.diagnostics();
      const im=diagnostics.jobs.find(j=>j.kind==="image")!;
      const re=diagnostics.jobs.find(j=>j.kind==="suggestion_refresh")!;
      expect(im.state).toBe("waiting_model");expect(re.state).toBe("generating_suggestions");
      service.cancelJob(im.id);await imageFailure;expect(ran).toBe(false);
      service.cancelJob(re.id);await refreshFailure;
      expect(service.get(cid).latest?.suggestions.map(s=>s.id)).toEqual(turn.suggestions.map(s=>s.id));
      const denied=await app.inject({method:"GET",url:"/v1/runtime/diagnostics/export/json",headers:{host:localHeaders.host}});
      expect(denied.statusCode).toBe(403);
      const exported=await app.inject({method:"GET",url:"/v1/runtime/diagnostics/export/json",headers:localHeaders});
      expect(exported.statusCode).toBe(200);expect(exported.body).not.toContain("PRIVATE_TEST_MARKER_772");expect(exported.body).not.toContain("input_hash");
      expect(exported.json().jobs.filter((j:{state:string})=>j.state==="cancelled")).toHaveLength(2);
    }finally{await app.close();}
  });

  it("recovers pre-answer interrupted job without rerunning the same request",async()=>{
    const ws=createTempWorkspace();cleanupDirs.push(ws.dir);
    const opts={configPath:ws.configPath,port:PORT,modelOverride:makeStubModel(ws.configPath),skipAutoModel:true,skipOfflineGuard:true};
    const first=await createApp(opts);let cid="",key=crypto.randomUUID().replace(/-/g,"");
    const query="Merge sort nedir?";
    try{
      cid=(await first.service.create(false)).id;
      // Fixture simulates a process loss after registry admission but before an answer exists.
      const registry=new JobRegistry(first.service.db);
      registry.create("chat",cid,key,digest(canonicalJson({query,suggestion_id:null})));
    }finally{await first.app.close();}
    const model=makeStubModel(ws.configPath);let calls=0;const original=model.generate.bind(model);model.generate=async(...args)=>{calls++;return original(...args);};
    const second=await createApp({...opts,modelOverride:model});
    try{
      expect(second.service.inferenceStatus(cid,key).state).toBe("interrupted");
      await expect(second.service.turn(cid,key,{query})).rejects.toThrow("INFERENCE_INTERRUPTED");
      expect(calls).toBe(0);expect(second.service.get(cid).messages).toHaveLength(0);
      await second.service.deleteConversation(cid);
      expect((await second.service.diagnostics()).jobs.some(j=>j.conversation_id===cid)).toBe(false);
    }finally{await second.app.close();}
  });

  it("cancels an active answer and queued turn without persisting partial messages",async()=>{
    const ws=createTempWorkspace();cleanupDirs.push(ws.dir);
    const model=makeStubModel(ws.configPath);const original=model.generate.bind(model);
    let entered!:()=>void;const started=new Promise<void>(r=>{entered=r;});
    let calls=0;
    model.generate=async(messages,purpose,signal)=>{
      if(++calls===1){entered();await new Promise<void>((_,reject)=>{if(signal?.aborted)reject(signal.reason);else signal?.addEventListener("abort",()=>reject(signal.reason),{once:true});});}
      return original(messages,purpose);
    };
    const {app,service}=await createApp({configPath:ws.configPath,port:PORT,modelOverride:model,skipAutoModel:true,skipOfflineGuard:true});
    try{
      const a=(await service.create(false)).id,b=(await service.create(false)).id;
      const ka=crypto.randomUUID().replace(/-/g,""),kb=crypto.randomUUID().replace(/-/g,"");
      const first=service.turn(a,ka,{query:"Merge sort?"});const firstError=expect(first).rejects.toThrow("INFERENCE_CANCELLED");
      await started;
      const second=service.turn(b,kb,{query:"Quick sort?"});const secondError=expect(second).rejects.toThrow("INFERENCE_CANCELLED");
      await new Promise(r=>setImmediate(r));
      const cancelled=await app.inject({method:"POST",url:`/v1/conversations/${b}/inference/${kb}/cancel`,headers:localHeaders,payload:{}});
      expect(cancelled.statusCode).toBe(200);await secondError;expect(calls).toBe(1);
      service.cancelInference(a,ka);await firstError;
      expect(service.inferenceStatus(a,ka).state).toBe("cancelled");
      expect(service.get(a).messages).toHaveLength(0);expect(service.get(b).messages).toHaveLength(0);
      const next=await service.turn(a,crypto.randomUUID().replace(/-/g,""),{query:"Merge sort nasıl çalışır?"});
      expect(next.messages).toHaveLength(2);
    }finally{await app.close();}
  });

  it("retains committed answer on cancellation of follow-up and supports explicit recovery",async()=>{
    const ws=createTempWorkspace();cleanupDirs.push(ws.dir);
    const model=makeStubModel(ws.configPath);const original=model.generate.bind(model);
    let block=true;let entered!:()=>void;const started=new Promise<void>(r=>{entered=r;});
    model.generate=async(messages,purpose,signal)=>{
      if(block&&purpose==="suggestions"){entered();await new Promise<void>((_,reject)=>{if(signal?.aborted)reject(signal.reason);else signal?.addEventListener("abort",()=>reject(signal.reason),{once:true});});}
      return original(messages,purpose);
    };
    const {app,service}=await createApp({configPath:ws.configPath,port:PORT,modelOverride:model,skipAutoModel:true,skipOfflineGuard:true});
    try{
      const cid=(await service.create(false)).id,key=crypto.randomUUID().replace(/-/g,"");
      const pending=service.turn(cid,key,{query:"Merge sort algoritması nasıl çalışır?"});
      await started;
      expect(service.inferenceStatus(cid,key).answer_committed).toBe(true);
      service.cancelInference(cid,key);
      const turn=await pending;expect(turn.status).toBe("suggestions_failed");expect(turn.error_code).toBe("INFERENCE_CANCELLED");expect(turn.messages).toHaveLength(2);
      expect(service.inferenceStatus(cid,key).result?.turn_id).toBe(turn.turn_id);
      block=false;
      const recovered=await service.refreshSuggestions(cid,turn.turn_id);
      expect(recovered.status).toBe("complete");expect(recovered.messages).toHaveLength(2);
      expect(recovered.suggestions.length).toBeGreaterThan(0);
    }finally{await app.close();}
  });

  it("streams a real observer sequence, persists before answer_ready and replays the same request without new inference", async () => {
    const ws = createTempWorkspace();
    cleanupDirs.push(ws.dir);
    const model = makeStubModel(ws.configPath);
    let streamCalls = 0;
    model.generateStreaming = async (messages, purpose, onSnapshot) => {
      streamCalls += 1;
      onSnapshot("Yerel");
      const result = await model.generate(messages, purpose);
      onSnapshot(result.text);
      return result;
    };
    const { app } = await createApp({ configPath: ws.configPath, port: PORT, modelOverride: model, skipAutoModel: true, skipOfflineGuard: true });
    try {
      const cid = (await app.inject({ method: "POST", url: "/v1/conversations", headers: localHeaders, payload: { consent: true } })).json().id;
      const key = crypto.randomUUID().replace(/-/g, "");
      const url = `/v1/conversations/${cid}/messages/stream`;
      const payload = { query: "Merge sort nasıl çalışır?", request_key: key };
      const denied = await app.inject({ method: "POST", url, headers: {host: localHeaders.host}, payload });
      expect(denied.statusCode).toBe(403);
      const res = await app.inject({ method: "POST", url, headers: localHeaders, payload });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/event-stream");
      const events = res.body.trim().split("\n\n").filter((f) => f.startsWith("event: ")).map((f) => {
        const [event, data] = f.split("\n");
        return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
      });
      expect(events.map((e) => e.event)).toEqual(["start", "answer_snapshot", "answer_snapshot", "answer_ready", "done"]);
      expect(events[1].data.text).toBe("Yerel");
      const turn = events[4].data;
      expect(turn.status).toBe("complete");
      expect(turn.model_runs.map((run: {stage: string}) => run.stage)).toEqual(["answer", "follow_up"]);
      expect(events[3].data.text).toBe(turn.messages[1].content);
      expect(streamCalls).toBe(1);
      const replay = await app.inject({ method: "POST", url, headers: localHeaders, payload });
      expect(replay.body).toContain(turn.turn_id);
      expect(replay.body).not.toContain("event: answer_snapshot");
      expect(streamCalls).toBe(1);
      const clicked = await app.inject({
        method: "POST", url: `/v1/conversations/${cid}/suggestions/${turn.suggestions[0].id}/execute/stream`,
        headers: localHeaders, payload: { request_key: crypto.randomUUID().replace(/-/g, "") },
      });
      expect(clicked.body).toContain("event: answer_ready");
      expect(clicked.body).toContain("event: done");
      expect(streamCalls).toBe(2);
    } finally { await app.close(); }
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
      expect(t1.model_runs.map((run: { stage: string }) => run.stage)).toEqual(["answer", "follow_up"]);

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
      expect(refreshed.suggestion_preferences.style).toBe("Akademik");
      const globalAfterRefresh = (await app.inject({method:"GET",url:"/v1/config",headers:localHeaders})).json();
      expect(globalAfterRefresh.suggestion_style).not.toBe("Akademik");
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
      expect(expanded5.suggestion_preferences.count).toBe(5);
      expect((await app.inject({method:"GET",url:"/v1/config",headers:localHeaders})).json().NUM_SUGGESTIONS).toBe(3);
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

  it("accepts large multi-byte prompts (>32k chars / >256KB) and validates /v1/speech/transcribe schema", async () => {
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

      // 145,000 Turkish chars ('ğ') = ~290,000 UTF-8 bytes (> old 32k char limit AND > old 262,144 byte limit)
      const largeQuery = `F06.04 KPI tutarlılığı raporu: ${"ğ".repeat(145_000)}`;
      const largeTurn = await app.inject({
        method: "POST",
        url: `/v1/conversations/${cid}/messages`,
        headers: localHeaders,
        payload: {
          query: largeQuery,
          request_key: crypto.randomUUID().replace(/-/g, ""),
        },
      });
      expect(largeTurn.statusCode).toBe(200);
      expect(largeTurn.json().status).toBe("complete");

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
});
