/**
 * Transactional end-to-end ACPQE-2B turn orchestration in Node.js + TypeScript.
 * Shares exact SQLite schema & API contract with backend/service.py.
 */
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  VALID_SUGGESTION_STYLES,
  type BehaviorEventRow,
  type ConfigUpdateResult,
  type ConfigView,
  type ContextAnalysisResponse,
  type ConversationDetail,
  type ConversationExport,
  type ConversationSummary,
  type ExportPredictionRow,
  type ExportSnapshotRow,
  type IntentKey,
  type ModelRunRecord,
  type ModelsRegistryResponse,
  type PreviewResponse,
  type RankedSuggestionCard,
  type RuntimeConfigData,
  type RuntimeStats,
  type RuntimePerformanceResponse,
  type TurnResponse,
} from "../../shared/types.js";
import { normalizeWeights, rankSuggestions } from "./acpqe/adaptiveRanking.js";
import { createBehaviorEvent, summarizeBehavior } from "./acpqe/behavioralLearning.js";
import { analyzeContext, buildContext } from "./acpqe/contextIntelligence.js";
import {
  canonicalJson,
  digest,
  FoundationError,
  PipelineError,
  SCHEMA_VERSION,
  type CandidateQuery,
  type ContextSnapshot,
  type ExpandedPrompt,
  type IntentResult,
} from "./acpqe/contracts.js";
import { expandPrompt } from "./acpqe/dynamicPromptExpansion.js";
import type { StageRunner } from "./acpqe/intentPrediction.js";
import { generateFollowUp } from "./acpqe/followUp.js";
import { generateCandidates } from "./acpqe/nextQueryGeneration.js";
import { ANSWER, EXPAND, REGISTRY } from "./acpqe/templates.js";
import {
  buildDefaultRuntimeConfig,
  computeConfigHash,
  mergeValidatedConfig,
  type BaseSettings,
} from "./config.js";
import { Database, nowIso, uid, type ConversationRow } from "./db.js";
import { listLocalGgufFiles, LocalGgufModel } from "./llm/gguf.js";
import { listOllamaModels, OllamaModel, runningOllamaModels } from "./llm/ollama.js";
import { activeProfile, estimatedTextTokens, performanceGroups, PROFILES } from "./llm/performanceProfiles.js";
import { sampleNvidia, sampleResources } from "./llm/runtimeTelemetry.js";
import { JobRegistry, RETENTION, safeError } from "./llm/jobRegistry.js";
import type { RuntimeJobKind, RuntimeJob, RuntimeDiagnostics } from "../../shared/types.js";
import { SessionScheduler, InferenceQueue } from "./llm/inferenceQueue.js";
import { TurnLifecycle, checkAbort, terminalState, abortCode } from "./llm/inferenceLifecycle.js";
import { heuristicIntent } from "./acpqe/intentPrediction.js";
import type { InferenceStatus } from "../../shared/types.js";
import type { ChatMessage, GenerationResult, ModelAdapter } from "./llm/types.js";
import { blockedAttempts } from "./offline.js";

export class Service {
  public readonly db: Database;
  public readonly baseSettings: BaseSettings;
  public readonly root: string;
  public model: ModelAdapter;
  private ggufModel: ModelAdapter;
  private readonly defaults: RuntimeConfigData;
  public runtimeCfg: RuntimeConfigData;
  public configId: string;
  private readonly sessions = new SessionScheduler(8, 32);
  private readonly inference = new InferenceQueue(8);
  private readonly lifecycles = new Map<string,TurnLifecycle>();
  private readonly registry:JobRegistry;
  private readonly activeJobs=new Map<string,TurnLifecycle>();
  private openJob(kind:RuntimeJobKind,cid:string|null,key:string|null,hash:string|null,tid:string|null=null):{id:string;job:TurnLifecycle}{
    if(this.closing)throw new PipelineError("SERVER_SHUTTING_DOWN");
    const id=this.registry.create(kind,cid,key,hash,tid);
    const job=new TurnLifecycle(cid??"",key??id,hash??"",600_000,status=>this.registry.update(id,status));
    if(tid)job.restore(tid);
    this.activeJobs.set(id,job);return {id,job};
  }
  private errorCode(err:unknown,job:TurnLifecycle):string{return job.signal.aborted?abortCode(job.signal):safeError(err instanceof PipelineError||err instanceof FoundationError?err.message:null)??"LOCAL_PIPELINE_ERROR";}
  public async diagnostics():Promise<RuntimeDiagnostics>{
    const resources=await sampleResources();const snapshot=this.registry.snapshot();
    const jobs=snapshot.jobs.map(row=>{const live=this.activeJobs.get(row.id);if(!live)return row;const s=live.status;return {...row,state:s.state,cancel_requested:s.cancel_requested,error_code:safeError(s.error_code),turn_id:s.turn_id??row.turn_id,updated_at:s.updated_at};});
    return {sampled_at:nowIso(),registry_degraded:this.registry.degraded,retention_terminal_jobs:RETENTION,jobs,events:snapshot.events,resources,queue:this.inference.stats,sessions:this.sessions.stats};
  }
  public cancelJob(id:string):RuntimeJob{
    const row=this.registry.get(id);if(!row)throw new PipelineError("INFERENCE_NOT_FOUND");
    const live=this.activeJobs.get(id);if(!live)return row;
    live.cancel();const status=live.status;return {...row,state:status.state,cancel_requested:status.cancel_requested,error_code:safeError(status.error_code),updated_at:status.updated_at};
  }
  private readonly shutdownController = new AbortController();
  private closing=false;
  private key(cid:string,key:string):string{return JSON.stringify([cid,key]);}
  private pruneLifecycles():void{for(const [id,job] of this.lifecycles){if(this.lifecycles.size<=128)break;if(job.terminal)this.lifecycles.delete(id);}}
  public inferenceStatus(cid:string,key:string):InferenceStatus {
    const job=this.lifecycles.get(this.key(cid,key));
    return this.db.transaction(c=>{
      this.db.conversation(c,cid);
      const row=c.prepare("SELECT id,status,error_code FROM turns WHERE conversation_id=? AND request_key=?").get(cid,key) as {id:string;status:string;error_code:string|null}|undefined;
      if(job){return {...job.status,...(job.terminal&&row?{result:this.buildTurnResponse(c,row.id)}:{})};}
      if(!row){const saved=this.registry.find(cid,key);if(!saved)throw new PipelineError("INFERENCE_NOT_FOUND");const j=saved.job;return {conversation_id:cid,request_key:key,state:j.state,answer_committed:false,turn_id:null,error_code:j.error_code,cancel_requested:j.cancel_requested,updated_at:j.updated_at};}
      return {conversation_id:cid,request_key:key,state:row.status==="processing"?"interrupted":row.status==="complete"?"completed":terminalState(row.error_code??"LOCAL_PIPELINE_ERROR"),answer_committed:true,turn_id:row.id,error_code:row.error_code,cancel_requested:false,updated_at:nowIso(),result:this.buildTurnResponse(c,row.id)};
    });
  }
  public cancelInference(cid:string,key:string):InferenceStatus {
    const job=this.lifecycles.get(this.key(cid,key));
    if(job)job.cancel();
    return this.inferenceStatus(cid,key);
  }
  public beginShutdown():void {
    if(this.closing)return;this.closing=true;
    this.shutdownController.abort(new PipelineError("SERVER_SHUTTING_DOWN"));
    for(const job of this.activeJobs.values())job.cancel("SERVER_SHUTTING_DOWN");
    this.sessions.stop();this.inference.stop();
  }
  public async shutdown():Promise<void>{this.beginShutdown();await this.sessions.idle();this.close();}

  private generateQueued(messages: ChatMessage[], purpose: "answer" | "suggestions" | "expanded_prompt", onSnapshot?: (text: string) => void, job?:TurnLifecycle): Promise<GenerationResult> {
    const signal=job?.signal??this.shutdownController.signal;
    checkAbort(signal);job?.transition("waiting_model");
    return this.inference.run(async wait => {
      checkAbort(signal);job?.transition(purpose==="suggestions"?"generating_suggestions":"generating_answer");
      const result = purpose !== "suggestions" && onSnapshot && this.model.generateStreaming
        ? await this.model.generateStreaming(messages, purpose, onSnapshot, signal)
        : await this.model.generate(messages, purpose, signal);
      checkAbort(signal);
      result.metrics.inference_queue_wait_ms = Number(wait.toFixed(3));
      return result;
    },signal);
  }

  public runAuxiliary<T>(kind:"image"|"speech",fn:(signal:AbortSignal)=>Promise<T>):Promise<T>{
    const {id,job}=this.openJob(kind,null,null,null);
    const promise=this.sessions.runSession("aux:"+id,async()=>{
      checkAbort(job.signal);job.transition("preparing");job.transition("waiting_model");
      return this.inference.run(async()=>{checkAbort(job.signal);job.transition("generating_answer");const result=await fn(job.signal);checkAbort(job.signal);return result;},job.signal);
    },job.signal);
    return promise.then(result=>{job.finish("completed");return result;}).catch(err=>{const code=this.errorCode(err,job);job.finish(terminalState(code),code);throw new PipelineError(code);}).finally(()=>this.activeJobs.delete(id));
  }

  constructor(db: Database, model: ModelAdapter, baseSettings: BaseSettings, root?: string) {
    this.db = db;
    this.model = model;
    this.ggufModel = model;
    this.baseSettings = baseSettings;
    this.root = path.resolve(root ?? db.root);
    this.defaults = buildDefaultRuntimeConfig(baseSettings);
    this.runtimeCfg = structuredClone(this.defaults);
    this.configId = computeConfigHash(this.runtimeCfg);

    this.db.transaction(
      (c) => {
        const savedRow = c
          .prepare(
            "SELECT redacted_payload FROM audit_logs WHERE event_type='runtime_config_updated' ORDER BY rowid DESC LIMIT 1",
          )
          .get() as { redacted_payload: string } | undefined;
        if (savedRow) {
          try {
            const parsed = JSON.parse(savedRow.redacted_payload) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              this.runtimeCfg = mergeValidatedConfig(this.runtimeCfg, parsed as Record<string, unknown>);
            }
          } catch {
            // Keep validated defaults if historical audit payload cannot be merged
          }
        }
        this.configId = computeConfigHash(this.runtimeCfg);
        c.prepare("INSERT OR IGNORE INTO config_snapshots VALUES(?,?,?)").run(
          this.configId,
          this.configId,
          canonicalJson(this.runtimeCfg),
        );

        // A single Studio process owns this DB; recover a previously committed answer.
        const interrupted=c.prepare("SELECT id FROM turns WHERE status='processing'").all() as {id:string}[];
        for(const row of interrupted){c.prepare("UPDATE turns SET status='suggestions_failed',error_code='INFERENCE_INTERRUPTED' WHERE id=?").run(row.id);this.db.audit(c,row.id,"turn_recovered",{error_code:"INFERENCE_INTERRUPTED"});}
        for (const [version, value] of REGISTRY) {
          const body = typeof value === "string" ? value : canonicalJson(value);
          const expectedHash = digest(body);
          c.prepare("INSERT OR IGNORE INTO prompt_templates VALUES(?,?,?,?)").run(
            digest(version),
            version,
            body,
            expectedHash,
          );
          const row = c.prepare("SELECT hash FROM prompt_templates WHERE version=?").get(version) as
            | { hash: string }
            | undefined;
          if (!row || row.hash !== expectedHash) {
            throw new PipelineError("TEMPLATE_VERSION_CONFLICT");
          }
        }
      },
      { write: true },
    );
    this.registry=new JobRegistry(this.db);
  }

  public async initRuntimeModel(): Promise<void> {
    this.model.settings = structuredClone(this.runtimeCfg);
    if (this.runtimeCfg.MODEL_PROVIDER === "ollama" && this.runtimeCfg.OLLAMA_MODEL) {
      await this.attachOllama(this.runtimeCfg.OLLAMA_MODEL, false);
      return;
    }
    if (!this.model.isLoaded) {
      const { available, models } = await listOllamaModels(2000);
      if (available && models.length > 0) {
        const preferred = models.find((m) => m.name.toLowerCase().includes("qwen3.5")) ?? models[0];
        await this.attachOllama(preferred.name, false);
      }
    }
  }

  public async attachOllama(modelName: string, persist = false): Promise<OllamaModel> {
    return this.sessions.runExclusive(async () => {
      this.runtimeCfg.MODEL_PROVIDER = "ollama";
      this.runtimeCfg.OLLAMA_MODEL = modelName;
      this.configId = computeConfigHash(this.runtimeCfg);
      this.db.transaction(
        (c) => {
          c.prepare("INSERT OR IGNORE INTO config_snapshots VALUES(?,?,?)").run(
            this.configId,
            this.configId,
            canonicalJson(this.runtimeCfg),
          );
          if (persist) {
            this.db.audit(c, uid(), "runtime_config_updated", this.runtimeCfg);
          }
        },
        { write: true },
      );
      if (this.model !== this.ggufModel) {
        this.model.close();
      }
      const om = new OllamaModel(modelName, structuredClone(this.runtimeCfg));
      await om.verify();
      this.model = om;
      return om;
    });
  }

  public async create(consent: boolean): Promise<{ id: string; consent: boolean; schema_version: number }> {
    return this.sessions.runSession("create:" + uid(), () =>
      this.db.transaction(
        (c) => {
          const cid = uid();
          c.prepare("INSERT INTO conversations VALUES(?,?,?,0)").run(cid, nowIso(), consent ? 1 : 0);
          this.db.audit(c, uid(), "conversation_created", { learning_enabled: Boolean(consent) });
          return { id: cid, consent: Boolean(consent), schema_version: SCHEMA_VERSION };
        },
        { write: true },
      ),
    );
  }

  public listConversations(): ConversationSummary[] {
    return this.db.transaction((c) => {
      const rows = c
        .prepare("SELECT id,created_at,consent,learning_epoch FROM conversations ORDER BY rowid DESC LIMIT 100")
        .all() as unknown as ConversationRow[];
      return rows.map((r) => ({
        id: String(r.id),
        created_at: String(r.created_at),
        consent: Number(r.consent),
        learning_epoch: Number(r.learning_epoch),
      }));
    });
  }

  private latestTurnRow(c: DatabaseSync, cid: string): Record<string, unknown> | undefined {
    return c.prepare("SELECT * FROM turns WHERE conversation_id=? ORDER BY rowid DESC LIMIT 1").get(cid) as
      | Record<string, unknown>
      | undefined;
  }

  private buildTurnResponse(c: DatabaseSync, tid: string): TurnResponse {
    const turn = c.prepare("SELECT * FROM turns WHERE id=?").get(tid) as Record<string, unknown>;
    const messages = (
      c.prepare("SELECT id,role,content,created_at FROM messages WHERE turn_id=? ORDER BY rowid").all(tid) as Array<
        Record<string, unknown>
      >
    ).map((r) => ({
      id: String(r.id),
      role: (r.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
      content: String(r.content),
      created_at: String(r.created_at),
    }));

    const cards = (
      c
        .prepare(
          `SELECT q.id,q.label,q.intent,q.source,r.score,r.rank,r.features
           FROM candidate_queries q JOIN ranking_results r ON r.candidate_id=q.id
           WHERE q.turn_id=? ORDER BY r.rank, r.score DESC, r.rowid`,
        )
        .all(tid) as Array<Record<string, unknown>>
    )
      .map((r) => {
        const feat = JSON.parse(String(r.features)) as Record<string, unknown>;
        const displayRank =
          typeof feat.display_rank === "number" && Number.isInteger(feat.display_rank) && feat.display_rank >= 1
            ? feat.display_rank
            : Number(r.rank);
        return {
          id: String(r.id),
          label: String(r.label),
          intent: String(r.intent) as IntentKey,
          source: String(r.source),
          score: Number(r.score),
          rank: displayRank,
          features: feat,
        };
      })
      .sort((a, b) => a.rank - b.rank || b.score - a.score)
      .map((card, idx) => ({ ...card, rank: idx + 1 })) as unknown as RankedSuggestionCard[];

    const promptRow = c.prepare("SELECT payload FROM expanded_prompts WHERE turn_id=?").get(tid) as
      | { payload: string }
      | undefined;

    const runs: ModelRunRecord[] = (
      c.prepare("SELECT stage,metadata FROM model_runs WHERE turn_id=? ORDER BY rowid").all(tid) as Array<
        Record<string, unknown>
      >
    ).map((r) => ({
      stage: String(r.stage),
      metadata: JSON.parse(String(r.metadata)) as Record<string, unknown>,
    }));

    const preferences = this.turnPreferences(c, tid);
    return {
      schema_version: SCHEMA_VERSION,
      suggestion_preferences: preferences,
      conversation_id: String(turn.conversation_id),
      turn_id: tid,
      status: String(turn.status) as TurnResponse["status"],
      error_code: turn.error_code ? String(turn.error_code) : null,
      messages,
      suggestions: cards,
      expanded_prompt: promptRow ? (JSON.parse(promptRow.payload) as ExpandedPrompt) : null,
      model_runs: runs,
    };
  }

  private turnPreferences(c: DatabaseSync, tid: string): {style: RuntimeConfigData["suggestion_style"]; count: number} | null {
    const row = c.prepare("SELECT redacted_payload FROM audit_logs WHERE correlation_id=? AND event_type='turn_suggestion_preferences' ORDER BY rowid DESC LIMIT 1").get(tid) as {redacted_payload:string} | undefined;
    if (!row) return null;
    try {
      const p = JSON.parse(row.redacted_payload) as {style:RuntimeConfigData["suggestion_style"];count:number};
      if (VALID_SUGGESTION_STYLES.includes(p.style) && Number.isInteger(p.count) && p.count >= 1 && p.count <= 5) return p;
    } catch { /* older or malformed audit */ }
    return null;
  }

  public get(cid: string): ConversationDetail {
    return this.db.transaction((c) => {
      const convo = this.db.conversation(c, cid);
      const latest = this.latestTurnRow(c, cid);
      const messages = this.db.history(c, cid, 40);
      return {
        schema_version: SCHEMA_VERSION,
        conversation: convo,
        messages,
        latest: latest ? this.buildTurnResponse(c, String(latest.id)) : null,
      };
    });
  }

  private logRun(
    c: DatabaseSync,
    tid: string,
    stage: string,
    result: GenerationResult,
    messageId: string | null = null,
    expandedId: string | null = null,
    effectiveConfigId: string = this.configId,
  ): void {
    c.prepare("INSERT INTO model_runs VALUES(?,?,?,?,?,?,?,?,?)").run(
      uid(),
      tid,
      effectiveConfigId,
      stage,
      messageId,
      expandedId,
      canonicalJson(result.metrics),
      digest(result.text),
      nowIso(),
    );
  }

  private pinnedMessageIds(c: DatabaseSync, cid: string): string[] {
    const row = c
      .prepare(
        "SELECT redacted_payload FROM audit_logs WHERE correlation_id=? AND event_type='context_pins_updated' ORDER BY rowid DESC LIMIT 1",
      )
      .get(cid) as { redacted_payload: string } | undefined;
    if (!row) return [];
    try {
      const parsed = JSON.parse(row.redacted_payload) as Record<string, unknown>;
      if (!Array.isArray(parsed?.pinned_message_ids)) return [];
      return Array.from(
        new Set(parsed.pinned_message_ids.filter((x): x is string => typeof x === "string" && x.trim().length > 0)),
      );
    } catch {
      return [];
    }
  }

  private injectedTerms(c: DatabaseSync, cid: string): string[] {
    const row = c
      .prepare(
        "SELECT redacted_payload FROM audit_logs WHERE correlation_id=? AND event_type='fidelity_shield_updated' ORDER BY rowid DESC LIMIT 1",
      )
      .get(cid) as { redacted_payload: string } | undefined;
    if (!row) return [];
    try {
      const parsed = JSON.parse(row.redacted_payload) as Record<string, unknown>;
      if (!Array.isArray(parsed?.injected_terms)) return [];
      return Array.from(
        new Set(
          parsed.injected_terms
            .filter((x): x is string => typeof x === "string")
            .map((x) => x.split(/\s+/).filter(Boolean).join(" ").trim())
            .filter(Boolean),
        ),
      );
    } catch {
      return [];
    }
  }

  private latestIntent(c: DatabaseSync, cid: string): string | null {
    const row = c
      .prepare(
        `SELECT p.payload
         FROM intent_predictions p
         JOIN context_snapshots s ON s.id = p.snapshot_id
         JOIN turns t ON t.id = s.turn_id
         WHERE t.conversation_id = ?
         ORDER BY t.rowid DESC
         LIMIT 1`,
      )
      .get(cid) as { payload: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.payload) as Record<string, unknown>;
      const val = parsed.next_intent ?? parsed.current;
      return typeof val === "string" ? val : null;
    } catch {
      return null;
    }
  }

  public async setMessagePin(
    cid: string,
    mid: string,
    pinned: boolean,
  ): Promise<{ conversation_id: string; pinned_message_ids: string[] }> {
    return this.sessions.runSession("conversation:" + cid, () =>
      this.db.transaction(
        (c) => {
          this.db.conversation(c, cid);
          const msg = c.prepare("SELECT id FROM messages WHERE id=? AND conversation_id=?").get(mid, cid);
          if (!msg) throw new PipelineError("MESSAGE_NOT_FOUND");
          let current = this.pinnedMessageIds(c, cid);
          if (pinned) {
            if (!current.includes(mid)) current.push(mid);
          } else {
            current = current.filter((x) => x !== mid);
          }
          this.db.audit(c, cid, "context_pins_updated", { pinned_message_ids: current });
          return { conversation_id: cid, pinned_message_ids: current };
        },
        { write: true },
      ),
    );
  }

  public async updateFidelityInject(
    cid: string,
    term: string,
    action: "add" | "remove",
  ): Promise<{ conversation_id: string; injected_terms: string[] }> {
    const clean = String(term ?? "").split(/\s+/).filter(Boolean).join(" ").trim();
    if (!clean || clean.length > 200) throw new PipelineError("INVALID_FIDELITY_TERM");
    if (action !== "add" && action !== "remove") throw new PipelineError("INVALID_FIDELITY_ACTION");

    return this.sessions.runSession("conversation:" + cid, () =>
      this.db.transaction(
        (c) => {
          this.db.conversation(c, cid);
          let current = this.injectedTerms(c, cid);
          const norm = clean.toLowerCase();
          if (action === "add") {
            if (!current.some((x) => x.toLowerCase() === norm)) {
              if (current.length >= 32) throw new PipelineError("FIDELITY_SHIELD_LIMIT");
              current.push(clean);
            }
          } else {
            current = current.filter((x) => x.toLowerCase() !== norm);
          }
          this.db.audit(c, cid, "fidelity_shield_updated", { injected_terms: current });
          return { conversation_id: cid, injected_terms: current };
        },
        { write: true },
      ),
    );
  }

  public contextAnalysis(cid: string): ContextAnalysisResponse {
    const snap = this.db.transaction((c) => {
      this.db.conversation(c, cid);
      return {
        rows: this.db.history(c, cid, 100),
        pinnedIds: this.pinnedMessageIds(c, cid),
        injected: this.injectedTerms(c, cid),
        latestIntent: this.latestIntent(c, cid),
      };
    });
    return analyzeContext(snap.rows, this.model, this.runtimeCfg, {
      conversationId: cid,
      intent: snap.latestIntent,
      pinnedMessageIds: snap.pinnedIds,
      injectedTerms: snap.injected,
    });
  }

  private buildAnswerMessages(c: DatabaseSync, cid: string, query: string, images?: string[]): ChatMessage[] {
    const rows = this.db.history(c, cid, 40);
    const history = rows.map((r) => ({ id: r.id, role: r.role, content: r.content }));
    if (history.length > 0 && history[history.length - 1].role === "user") {
      throw new PipelineError("INCOMPLETE_HISTORY");
    }
    while (history.length > 0 && history[0].role !== "user") {
      history.shift();
    }
    const pinnedSet = this.runtimeCfg.lock_pinned ? new Set(this.pinnedMessageIds(c, cid)) : new Set<string>();
    const totalChars = (): number =>
      history.reduce((acc, r) => acc + r.content.length, 0) + query.length + ANSWER[1].length;

    while (history.length > 0 && totalChars() > this.runtimeCfg.MAX_INPUT_CHARS) {
      let evictPair = -1;
      for (let idx = 0; idx < history.length - 1; idx += 2) {
        if (!pinnedSet.has(history[idx].id) && !pinnedSet.has(history[idx + 1].id)) {
          evictPair = idx;
          break;
        }
      }
      if (evictPair >= 0) {
        history.splice(evictPair, 2);
      } else {
        if (this.model instanceof OllamaModel && activeProfile(this.runtimeCfg) !== "custom") throw new PipelineError("PROMPT_TOKEN_LIMIT");
        history.splice(0, 2);
      }
    }
    const build = (): ChatMessage[] => [
      { role: "system", content: ANSWER[1] },
      ...history.map((r) => ({ role: r.role, content: r.content })),
      images && images.length > 0 ? { role: "user", content: query, images } : { role: "user", content: query },
    ];
    // Only explicit performance presets on actual Ollama text turns. Never truncate the current query.
    if (this.model instanceof OllamaModel && activeProfile(this.runtimeCfg) !== "custom" && !images?.length) {
      while (estimatedTextTokens(build(), (s) => this.model.tokenize(s)) > this.runtimeCfg.MAX_CONTEXT_TOKENS) {
        const idx = history.findIndex((r, i) => i % 2 === 0 && i+1 < history.length && !pinnedSet.has(r.id) && !pinnedSet.has(history[i+1].id));
        if (idx < 0) throw new PipelineError("PROMPT_TOKEN_LIMIT");
        history.splice(idx, 2);
      }
    }
    return build();
  }

  private findCandidate(
    c: DatabaseSync,
    cid: string,
    sid: string,
  ): { row: Record<string, unknown>; candidate: CandidateQuery } {
    const row = c
      .prepare(
        `SELECT q.*,s.id AS snapshot_id,s.payload AS snapshot
         FROM candidate_queries q JOIN turns t ON t.id=q.turn_id
         JOIN context_snapshots s ON s.turn_id=t.id
         WHERE q.id=? AND t.conversation_id=?`,
      )
      .get(sid, cid) as Record<string, unknown> | undefined;
    if (!row) throw new PipelineError("SUGGESTION_NOT_FOUND");
    const candidate: CandidateQuery = {
      id: String(row.id),
      label: String(row.label),
      intent: String(row.intent) as IntentKey,
      source: String(row.source),
      schema_version: Number(row.schema_version ?? SCHEMA_VERSION),
    };
    return { row, candidate };
  }

  private behaviorStats(c: DatabaseSync, cid: string, convo: ConversationRow): Record<string, Record<string, number>> {
    if (!convo.consent) return {};
    const rows = c
      .prepare("SELECT intent,event_type FROM behavior_events WHERE conversation_id=? AND epoch=?")
      .all(cid, convo.learning_epoch) as Array<{ intent: string; event_type: string }>;
    return summarizeBehavior(rows);
  }

  private recordEvent(
    c: DatabaseSync,
    cid: string,
    convo: ConversationRow,
    candidate: CandidateQuery,
    kind: "impression" | "click" | "like" | "dislike",
    correlationId?: string,
  ): string | null {
    if (!convo.consent) return null;
    const ev = createBehaviorEvent(candidate, kind, convo.learning_epoch);
    const before = this.behaviorStats(c, cid, convo)[ev.intent] ?? {};
    const eid = uid();
    const res = c
      .prepare("INSERT OR IGNORE INTO behavior_events VALUES(?,?,?,?,?,?,?,?)")
      .run(eid, cid, ev.candidate_id, ev.intent, ev.event_type, ev.epoch, ev.schema_version, nowIso());
    if (res.changes > 0) {
      const after = this.behaviorStats(c, cid, convo)[ev.intent] ?? {};
      this.db.audit(c, correlationId ?? uid(), "learning_event", {
        kind,
        intent: ev.intent,
        epoch: ev.epoch,
        counts_before: before,
        counts_after: after,
      });
      return eid;
    }
    return null;
  }

  public async turn(
    cid: string,
    requestKey: string,
    opts: { query?: string; suggestionId?: string; images?: string[] },
    observer?: { onSnapshot: (text: string) => void; onAnswerReady: (text: string) => void },
  ): Promise<TurnResponse> {
    const notify = (fn: ((text: string) => void) | undefined, text: string) => {
      try { fn?.(text); } catch { /* transport cannot corrupt persistence */ }
    };
    const hasQuery = opts.query !== undefined;
    const hasSugg = opts.suggestionId !== undefined;
    if (hasQuery === hasSugg) {
      throw new PipelineError("EXACTLY_ONE_TURN_INPUT_REQUIRED");
    }
    const maxAllowedQueryChars = Math.max(250_000, this.runtimeCfg.MAX_INPUT_CHARS);
    if (
      hasQuery &&
      (typeof opts.query !== "string" || !opts.query.trim() || opts.query.length > maxAllowedQueryChars)
    ) {
      throw new PipelineError("INVALID_USER_MESSAGE");
    }

    const requestHash = digest(canonicalJson({ query:opts.query??null,suggestion_id:opts.suggestionId??null,...(opts.images?.length?{images_hash:digest(canonicalJson(opts.images))}:{}) }));
    if(this.closing)throw new PipelineError("SERVER_SHUTTING_DOWN");
    const id=this.key(cid,requestKey);
    const previous=this.lifecycles.get(id);
    if(previous){if(previous.hash!==requestHash)throw new PipelineError("IDEMPOTENCY_KEY_CONFLICT");if(!previous.terminal&&previous.promise)return previous.promise;}
    const saved=this.registry.find(cid,requestKey);
    if(saved){if(saved.hash!==requestHash)throw new PipelineError("IDEMPOTENCY_KEY_CONFLICT");const status=this.inferenceStatus(cid,requestKey);if(status.result)return status.result;throw new PipelineError(status.error_code??"INFERENCE_INTERRUPTED");}
    const {id:registryId,job}=this.openJob(opts.suggestionId?"suggestion_execute":"chat",cid,requestKey,requestHash);
    this.lifecycles.set(id,job);this.pruneLifecycles();
    job.promise=this.runTurn(cid,requestKey,opts,requestHash,job,observer,notify).then(turn=>{
      job.restore(turn.turn_id);
      const code=turn.error_code;
      job.finish(code?terminalState(code):"completed",code);return turn;
    }).catch(err=>{const code=this.errorCode(err,job);job.finish(terminalState(code),code);throw new PipelineError(code);}).finally(()=>this.activeJobs.delete(registryId));
    return job.promise;
  }

  private async runTurn(cid:string,requestKey:string,opts:{query?:string;suggestionId?:string;images?:string[]},requestHash:string,job:TurnLifecycle,observer:{onSnapshot:(text:string)=>void;onAnswerReady:(text:string)=>void}|undefined,notify:(fn:((text:string)=>void)|undefined,text:string)=>void):Promise<TurnResponse>{
    return this.sessions.runSession("conversation:" + cid, async () => {
      checkAbort(job.signal);job.transition("preparing");
      // Phase 1: Validate idempotency, prepare prompt & context
      const prep = this.db.transaction((c) => {
        const convo = this.db.conversation(c, cid);
        const prior = c
          .prepare("SELECT id,request_hash FROM turns WHERE conversation_id=? AND request_key=?")
          .get(cid, requestKey) as { id: string; request_hash: string } | undefined;
        if (prior) {
          if (prior.request_hash !== requestHash) {
            throw new PipelineError("IDEMPOTENCY_KEY_CONFLICT");
          }
          return { existing: this.buildTurnResponse(c, prior.id) };
        }
        const countRow = c.prepare("SELECT COUNT(*) as cnt FROM turns WHERE conversation_id=?").get(cid) as {
          cnt: number;
        };
        if (countRow.cnt >= 100) {
          throw new PipelineError("CONVERSATION_TURN_LIMIT_EXPORT_OR_NEW");
        }

        const latest = this.latestTurnRow(c, cid);
        const pinnedIds = this.pinnedMessageIds(c, cid);
        const injected = this.injectedTerms(c, cid);
        const priorIntent = this.latestIntent(c, cid);
        const stats = this.behaviorStats(c, cid, convo);

        let expanded: ExpandedPrompt | null = null;
        let selected: CandidateQuery | null = null;
        let previousSnapshotId: string | null = null;
        let queryText: string;
        let promptMessages: ChatMessage[];

        if (opts.suggestionId !== undefined) {
          const found = this.findCandidate(c, cid, opts.suggestionId);
          if (!latest || String(found.row.turn_id) !== String(latest.id) || String(latest.status) !== "complete") {
            throw new PipelineError("STALE_SUGGESTION");
          }
          const snap = JSON.parse(String(found.row.snapshot)) as ContextSnapshot;
          expanded = expandPrompt(found.candidate, snap, this.model, this.runtimeCfg, {
            outputFormat: this.runtimeCfg.output_format,
            injectedTerms: injected,
          });
          selected = found.candidate;
          previousSnapshotId = String(found.row.snapshot_id);
          queryText = found.candidate.label;
          promptMessages = [
            { role: "system", content: ANSWER[1] },
            { role: "user", content: expanded.text },
          ];
        } else {
          queryText = (opts.query ?? "").trim();
          promptMessages = this.buildAnswerMessages(c, cid, queryText, opts.images);
        }

        return {
          existing: null,
          convo,
          pinnedIds,
          priorIntent,
          stats,
          expanded,
          selected,
          previousSnapshotId,
          queryText,
          promptMessages,
        };
      });

      if (prep.existing) return prep.existing;

      const tid = uid();
      const userId = uid();
      const assistantId = uid();

      // Phase 2: Generate primary answer (outside SQLite write lock so reads remain fast)
      let answerResult: GenerationResult;
      try {
        const purpose = prep.expanded ? "expanded_prompt" : "answer";
        answerResult = await this.generateQueued(prep.promptMessages, purpose, observer ? (text) => notify(observer.onSnapshot, text) : undefined, job);
      } catch (err) {
        if (err instanceof FoundationError || err instanceof PipelineError) {
          throw new PipelineError(err.message);
        }
        throw new PipelineError("LOCAL_MODEL_ERROR");
      }

      checkAbort(job.signal);
      // Phase 3: Commit turn, user message, optional expanded prompt + click, assistant message, and answer run
      const historyAfterAnswer = this.db.transaction(
        (c) => {
          c.prepare("INSERT INTO turns VALUES(?,?,?,?,?,?,?)").run(
            tid,
            cid,
            requestKey,
            requestHash,
            nowIso(),
            null,
            "processing",
          );
          c.prepare("INSERT INTO messages VALUES(?,?,?,?,?,?)").run(
            userId,
            cid,
            tid,
            "user",
            prep.queryText,
            nowIso(),
          );
          let expandedId: string | null = null;
          if (prep.expanded && prep.selected && prep.previousSnapshotId) {
            expandedId = uid();
            c.prepare("INSERT INTO expanded_prompts VALUES(?,?,?,?,?,?,?,?)").run(
              expandedId,
              tid,
              prep.selected.id,
              prep.previousSnapshotId,
              digest(EXPAND[0]),
              canonicalJson(prep.expanded),
              prep.expanded.prompt_hash,
              prep.expanded.token_count,
            );
            this.recordEvent(c, cid, prep.convo, prep.selected, "click", tid);
          }
          c.prepare("INSERT INTO messages VALUES(?,?,?,?,?,?)").run(
            assistantId,
            cid,
            tid,
            "assistant",
            answerResult.text,
            nowIso(),
          );
          this.logRun(c, tid, "answer", answerResult, assistantId, expandedId);
          this.db.audit(c, tid, "turn_suggestion_preferences", {style:this.runtimeCfg.suggestion_style,count:this.runtimeCfg.NUM_SUGGESTIONS});
          return {
            rows: this.db.history(c, cid, 100),
            stats: this.behaviorStats(c, cid, prep.convo),
          };
        },
        { write: true },
      );

      // Answer is durable before notifying the client; suggestions follow separately.
      job.commit(tid);
      notify(observer?.onAnswerReady, answerResult.text);

      // Phase 4: M01 -> shared M02/M03 inference -> M04
      const stageRuns: Array<{ stage: string; result: GenerationResult }> = [];
      const stageErrors: Array<{ stage: string; error_code: string }> = [];

      const runStage: StageRunner = async (stage, rows, purpose) => {
        try {
          const result = await this.generateQueued(rows, purpose, undefined, job);
          stageRuns.push({ stage, result });
          return result;
        } catch (err) {
          const code = err instanceof Error ? err.message : "LOCAL_MODEL_ERROR";
          stageErrors.push({ stage, error_code: code });
          if (code === "INVALID_MODEL_OUTPUT" || code === "PROMPT_TOKEN_LIMIT" || code === "INPUT_CHARACTER_LIMIT") {
            throw new PipelineError(code);
          }
          throw err instanceof FoundationError ? err : new PipelineError(code);
        }
      };

      let snap: ContextSnapshot | null = null;
      let intent: IntentResult | null = null;
      let ranked: ReturnType<typeof rankSuggestions> | null = null;
      let failureCode: string | null = null;

      try {
        checkAbort(job.signal);
        snap = buildContext(historyAfterAnswer.rows, this.model, this.runtimeCfg, historyAfterAnswer.stats, {
          pinnedMessageIds: prep.pinnedIds,
          intent: prep.priorIntent,
        });
        const targetCount = Math.max(1, Math.min(5, this.runtimeCfg.NUM_SUGGESTIONS));
        const followUp = await generateFollowUp(snap, this.model, this.runtimeCfg, runStage, targetCount);
        checkAbort(job.signal);
        intent = followUp.intent;
        const proposals = followUp.proposals;
        ranked = rankSuggestions(proposals, snap, intent, historyAfterAnswer.stats, {
          weights: this.runtimeCfg.ranking_weights,
          minObservations: this.runtimeCfg.min_observations,
          smoothing: this.runtimeCfg.smoothing,
          style: this.runtimeCfg.suggestion_style,
        });
      } catch (err) {
        failureCode = err instanceof Error ? err.message : "LOCAL_PIPELINE_ERROR";
      }

      // Phase 5: Persist analysis traces + candidates/ranking atomically
      try { return this.db.transaction(
        (c) => {
          for (const errRec of stageErrors) {
            this.db.audit(c, tid, "analysis_model_error", errRec);
          }
          for (const sr of stageRuns) {
            this.logRun(c, tid, sr.stage, sr.result);
          }
          if (snap) {
            const snapId = uid();
            c.prepare("INSERT INTO context_snapshots VALUES(?,?,?,?,?,?,?)").run(
              snapId,
              tid,
              assistantId,
              snap.schema_version,
              canonicalJson(snap),
              snap.input_hash,
              snap.token_count,
            );
            if (intent) {
              const predId = uid();
              c.prepare("INSERT INTO intent_predictions VALUES(?,?,?,?)").run(
                predId,
                snapId,
                intent.schema_version,
                canonicalJson(intent),
              );
              if (ranked && !failureCode) {
                c.exec("SAVEPOINT save_candidates");
                try {
                  for (const card of ranked) {
                    const q = card.candidate;
                    c.prepare("INSERT INTO candidate_queries VALUES(?,?,?,?,?,?,?)").run(
                      q.id,
                      predId,
                      tid,
                      q.label,
                      q.intent,
                      q.source,
                      q.schema_version,
                    );
                    const storedRank = Math.min(3, Math.max(1, card.rank));
                    c.prepare("INSERT INTO ranking_results VALUES(?,?,?,?,?,?)").run(
                      uid(),
                      q.id,
                      card.score,
                      storedRank,
                      canonicalJson({ ...card.features, display_rank: card.rank }),
                      card.schema_version,
                    );
                    this.recordEvent(c, cid, prep.convo, q, "impression", tid);
                  }
                  c.exec("RELEASE save_candidates");
                  c.prepare("UPDATE turns SET status='complete' WHERE id=?").run(tid);
                  this.db.audit(c, tid, "turn_completed", {
                    candidate_count: ranked.length,
                    expanded: prep.expanded !== null,
                  });
                } catch (e) {
                  c.exec("ROLLBACK TO save_candidates");
                  c.exec("RELEASE save_candidates");
                  throw e;
                }
              }
            }
          }

          if (failureCode) {
            c.prepare("UPDATE turns SET status='suggestions_failed',error_code=? WHERE id=?").run(failureCode, tid);
            this.db.audit(c, tid, "suggestions_failed", { error_code: failureCode });
          }

          return this.buildTurnResponse(c, tid);
        },
        { write: true },
      ); } catch(err) {
        // Already committed answer is not rolled back with analysis.
        return this.db.transaction(c=>{c.prepare("UPDATE turns SET status='suggestions_failed',error_code=? WHERE id=? AND status='processing'").run("ANALYSIS_PERSIST_FAILED",tid);return this.buildTurnResponse(c,tid);},{write:true,enforceBudget:false});
      }
    },job.signal);
  }

  public previewSuggestion(cid: string, sid: string): PreviewResponse {
    return this.db.transaction((c) => {
      this.db.conversation(c, cid);
      const { row, candidate } = this.findCandidate(c, cid, sid);
      const snap = JSON.parse(String(row.snapshot)) as ContextSnapshot;
      const injected = this.injectedTerms(c, cid);
      const expanded = expandPrompt(candidate, snap, this.model, this.runtimeCfg, {
        outputFormat: this.runtimeCfg.output_format,
        injectedTerms: injected,
      });
      return {
        schema_version: SCHEMA_VERSION,
        suggestion_id: candidate.id,
        label: candidate.label,
        intent: candidate.intent,
        output_format: this.runtimeCfg.output_format,
        injected_terms: injected,
        expanded_prompt: expanded,
      };
    });
  }

  public async refreshSuggestions(
    cid: string,
    tid: string,
    opts: {
      pinnedIds?: string[];
      excludeIntents?: string[];
      excludeLabels?: string[];
      style?: string;
      count?: number;
      preserveExisting?: boolean;
    } = {},
  ): Promise<TurnResponse> {
    const {id,job}=this.openJob("suggestion_refresh",cid,null,null,tid);
    const promise=this.sessions.runSession("conversation:" + cid, async () => {
      checkAbort(job.signal);job.transition("preparing");
      const prep = this.db.transaction(
        (c) => {
          const convo = this.db.conversation(c, cid);
          const latest = this.latestTurnRow(c, cid);
          if (
            !latest ||
            String(latest.id) !== tid ||
            (String(latest.status) !== "complete" && String(latest.status) !== "suggestions_failed")
          ) {
            throw new PipelineError("STALE_SUGGESTION");
          }
          const previous = this.turnPreferences(c, tid);
          const cfg = mergeValidatedConfig(this.runtimeCfg, {
            suggestion_style: opts.style ?? previous?.style ?? this.runtimeCfg.suggestion_style,
            NUM_SUGGESTIONS: opts.count ?? previous?.count ?? this.runtimeCfg.NUM_SUGGESTIONS,
          });
          const effectiveConfigId = computeConfigHash(cfg);
          c.prepare("INSERT OR IGNORE INTO config_snapshots VALUES(?,?,?)").run(effectiveConfigId, effectiveConfigId, canonicalJson(cfg));
          const targetCount = Math.max(1, Math.min(5, cfg.NUM_SUGGESTIONS));
          let snapRow = c.prepare("SELECT id, payload FROM context_snapshots WHERE turn_id=?").get(tid) as
            | { id: string; payload: string }
            | undefined;
          if (!snapRow && latest.status==="suggestions_failed") {
            const assistant=c.prepare("SELECT id FROM messages WHERE turn_id=? AND role='assistant'").get(tid) as {id:string}|undefined;
            if(!assistant)throw new PipelineError("SNAPSHOT_NOT_FOUND");
            const snap=buildContext(this.db.history(c,cid,100),this.model,cfg,this.behaviorStats(c,cid,convo),{pinnedMessageIds:this.pinnedMessageIds(c,cid),intent:this.latestIntent(c,cid)});
            snapRow={id:uid(),payload:canonicalJson(snap)};
            c.prepare("INSERT INTO context_snapshots VALUES(?,?,?,?,?,?,?)").run(snapRow.id,tid,assistant.id,snap.schema_version,snapRow.payload,snap.input_hash,snap.token_count);
          }
          if (!snapRow) throw new PipelineError("SNAPSHOT_NOT_FOUND");
          let predRow = c.prepare("SELECT id, payload FROM intent_predictions WHERE snapshot_id=?").get(snapRow.id) as
            | { id: string; payload: string }
            | undefined;
          if(!predRow&&latest.status==="suggestions_failed"){
            const intent=heuristicIntent(JSON.parse(snapRow.payload) as ContextSnapshot);
            predRow={id:uid(),payload:canonicalJson(intent)};
            c.prepare("INSERT INTO intent_predictions VALUES(?,?,?,?)").run(predRow.id,snapRow.id,intent.schema_version,predRow.payload);
            this.db.audit(c,tid,"suggestion_recovery_prepared",{intent_source:intent.source});
          }
          if (!predRow) throw new PipelineError("PREDICTION_NOT_FOUND");

          const existingRows = c
            .prepare(
              `SELECT q.id, q.label, q.intent, q.source, q.schema_version
               FROM candidate_queries q JOIN ranking_results r ON r.candidate_id=q.id
               WHERE q.turn_id=? ORDER BY r.rank, r.score DESC, r.rowid`,
            )
            .all(tid) as Array<Record<string, unknown>>;
          const allTurnLabels = (
            c.prepare("SELECT label FROM candidate_queries WHERE turn_id=?").all(tid) as Array<{ label: string }>
          ).map((r) => r.label);

          const pinnedSet = new Set(opts.pinnedIds ?? []);
          const toCandidate = (r: Record<string, unknown>): CandidateQuery => ({
            id: String(r.id),
            label: String(r.label),
            intent: String(r.intent) as IntentKey,
            source: String(r.source),
            schema_version: Number(r.schema_version ?? SCHEMA_VERSION),
          });
          const pinnedCards = existingRows.filter((r) => pinnedSet.has(String(r.id))).map(toCandidate);
          const unpinnedCards = existingRows.filter((r) => !pinnedSet.has(String(r.id))).map(toCandidate);
          const kept: CandidateQuery[] = (
            opts.preserveExisting ? [...pinnedCards, ...unpinnedCards] : pinnedCards
          ).slice(0, targetCount);

          const snap = JSON.parse(snapRow.payload) as ContextSnapshot;
          const intentObj = JSON.parse(predRow.payload) as IntentResult;
          const stats = this.behaviorStats(c, cid, convo);

          if (kept.length >= targetCount) {
            const trimmed = kept.slice(0, targetCount);
            const reRanked = rankSuggestions(trimmed, snap, intentObj, stats, {
              weights: cfg.ranking_weights,
              minObservations: cfg.min_observations,
              smoothing: cfg.smoothing,
              style: cfg.suggestion_style,
              pinnedIds: pinnedSet,
            });
            c.exec("SAVEPOINT trim_candidates");
            try {
              c.prepare(
                "DELETE FROM ranking_results WHERE candidate_id IN (SELECT id FROM candidate_queries WHERE turn_id=?)",
              ).run(tid);
              for (const card of reRanked) {
                const storedRank = Math.min(3, Math.max(1, card.rank));
                c.prepare("INSERT INTO ranking_results VALUES(?,?,?,?,?,?)").run(
                  uid(),
                  card.candidate.id,
                  card.score,
                  storedRank,
                  canonicalJson({ ...card.features, display_rank: card.rank }),
                  card.schema_version,
                );
              }
              c.exec("RELEASE trim_candidates");
            } catch (e) {
              c.exec("ROLLBACK TO trim_candidates");
              c.exec("RELEASE trim_candidates");
              throw e;
            }
            this.db.audit(c, tid, "turn_suggestion_preferences", {style:cfg.suggestion_style,count:targetCount});
            return { done: this.buildTurnResponse(c, tid) };
          }

          return {
            done: null,
            cfg,
            effectiveConfigId,
            convo,
            predId: predRow.id,
            snap,
            intentObj,
            kept,
            userPinnedSet: pinnedSet,
            targetCount,
            allTurnLabels,
            stats,
          };
        },
        { write: true },
      );

      if (prep.done) return prep.done;

      const needed = prep.targetCount - prep.kept.length;
      const banIntents = new Set<string>([...(opts.excludeIntents ?? []), ...prep.kept.map((k) => k.intent)]);
      const banLabels = [...(opts.excludeLabels ?? []), ...prep.allTurnLabels];

      const stageRuns: Array<{ stage: string; result: GenerationResult }> = [];
      const runStage: StageRunner = async (stage, rows, purpose) => {
        try {
          const result = await this.generateQueued(rows, purpose, undefined, job);
          stageRuns.push({ stage, result });
          return result;
        } catch (err) {
          const code = err instanceof Error ? err.message : "LOCAL_MODEL_ERROR";
          this.db.transaction(
            (c) => this.db.audit(c, tid, "refresh_model_error", { stage, error_code: code }),
            { write: true },
          );
          throw new PipelineError(code);
        }
      };

      const newProposals = await generateCandidates(prep.snap, prep.intentObj, this.model, prep.cfg, runStage, {
        style: prep.cfg.suggestion_style,
        excludeIntents: banIntents,
        excludeLabels: banLabels,
        count: needed,
      });

      checkAbort(job.signal);
      const combined = [...prep.kept, ...newProposals];
      const keptIds = new Set(prep.kept.map((k) => k.id));
      const ranked = rankSuggestions(combined, prep.snap, prep.intentObj, prep.stats, {
        weights: prep.cfg.ranking_weights,
        minObservations: prep.cfg.min_observations,
        smoothing: prep.cfg.smoothing,
        style: prep.cfg.suggestion_style,
        pinnedIds: prep.userPinnedSet,
      });

      return this.db.transaction(
        (c) => {
          for (const sr of stageRuns) {
            // Model options are protected by the config barrier; record the effective turn-local override separately.
            sr.result.metrics.effective_config_hash = prep.effectiveConfigId;
            this.logRun(c, tid, sr.stage, sr.result, null, null, prep.effectiveConfigId);
          }
          c.exec("SAVEPOINT refresh_candidates");
          try {
            c.prepare(
              "DELETE FROM ranking_results WHERE candidate_id IN (SELECT id FROM candidate_queries WHERE turn_id=?)",
            ).run(tid);
            for (const card of ranked) {
              const q = card.candidate;
              if (!keptIds.has(q.id)) {
                c.prepare("INSERT INTO candidate_queries VALUES(?,?,?,?,?,?,?)").run(
                  q.id,
                  prep.predId,
                  tid,
                  q.label,
                  q.intent,
                  q.source,
                  q.schema_version,
                );
              }
              const storedRank = Math.min(3, Math.max(1, card.rank));
              c.prepare("INSERT INTO ranking_results VALUES(?,?,?,?,?,?)").run(
                uid(),
                q.id,
                card.score,
                storedRank,
                canonicalJson({ ...card.features, display_rank: card.rank }),
                card.schema_version,
              );
              if (!keptIds.has(q.id)) {
                this.recordEvent(c, cid, prep.convo, q, "impression", tid);
              }
            }
            c.prepare("UPDATE turns SET status='complete', error_code=NULL WHERE id=?").run(tid);
            c.exec("RELEASE refresh_candidates");
          } catch (e) {
            c.exec("ROLLBACK TO refresh_candidates");
            c.prepare("UPDATE turns SET status='complete', error_code=NULL WHERE id=?").run(tid);
            c.exec("RELEASE refresh_candidates");
            throw e;
          }
          this.db.audit(c, tid, "turn_suggestion_preferences", {style:prep.cfg.suggestion_style,count:prep.targetCount});
          this.db.audit(c, tid, "suggestions_refreshed", {
            kept: prep.kept.length,
            generated: newProposals.length,
          });
          return this.buildTurnResponse(c, tid);
        },
        { write: true },
      );
    },job.signal);
    return promise.then(result=>{job.finish("completed");return result;}).catch(err=>{const code=this.errorCode(err,job);job.finish(terminalState(code),code);throw new PipelineError(code);}).finally(()=>this.activeJobs.delete(id));
  }

  public async feedback(
    cid: string,
    sid: string,
    rating: number,
  ): Promise<{ recorded: boolean; already_recorded: boolean }> {
    if (rating !== 1 && rating !== -1) {
      throw new PipelineError("INVALID_FEEDBACK_RATING");
    }
    return this.sessions.runSession("conversation:" + cid, () =>
      this.db.transaction(
        (c) => {
          const convo = this.db.conversation(c, cid);
          if (!convo.consent) throw new PipelineError("LEARNING_CONSENT_REQUIRED");
          const { candidate } = this.findCandidate(c, cid, sid);
          const old = c
            .prepare(
              "SELECT event_type FROM behavior_events WHERE candidate_id=? AND epoch=? AND event_type IN('like','dislike')",
            )
            .get(sid, convo.learning_epoch) as { event_type: string } | undefined;
          const kind = rating === 1 ? "like" : "dislike";
          if (old) {
            if (old.event_type !== kind) throw new PipelineError("FEEDBACK_ALREADY_RECORDED");
            return { recorded: false, already_recorded: true };
          }
          const eid = this.recordEvent(c, cid, convo, candidate, kind);
          c.prepare("INSERT INTO feedback_events VALUES(?,?,?,?)").run(uid(), eid, rating, nowIso());
          return { recorded: true, already_recorded: false };
        },
        { write: true },
      ),
    );
  }

  public async reset(
    cid: string,
    consent?: boolean | null,
  ): Promise<{ learning_epoch: number; consent: boolean; prior_events_archived: boolean }> {
    return this.sessions.runSession("conversation:" + cid, () =>
      this.db.transaction(
        (c) => {
          const convo = this.db.conversation(c, cid);
          const enabled = consent === undefined || consent === null ? convo.consent : consent ? 1 : 0;
          const epoch = convo.learning_epoch + 1;
          c.prepare("UPDATE conversations SET learning_epoch=?,consent=? WHERE id=?").run(epoch, enabled, cid);
          this.db.audit(c, uid(), "learning_reset", { new_epoch: epoch, enabled: Boolean(enabled) });
          return { learning_epoch: epoch, consent: Boolean(enabled), prior_events_archived: true };
        },
        { write: true },
      ),
    );
  }

  public exportConversation(cid: string): ConversationExport {
    return this.db.transaction((c) => {
      const convo = this.db.conversation(c, cid);
      const tids = (
        c.prepare("SELECT id FROM turns WHERE conversation_id=? ORDER BY rowid").all(cid) as Array<{ id: string }>
      ).map((r) => r.id);
      return {
        schema_version: SCHEMA_VERSION,
        conversation: convo,
        turns: tids.map((t) => this.buildTurnResponse(c, t)),
        context_snapshots: c
          .prepare(
            "SELECT s.* FROM context_snapshots s JOIN turns t ON t.id=s.turn_id WHERE t.conversation_id=?",
          )
          .all(cid) as unknown as ExportSnapshotRow[],
        intent_predictions: c
          .prepare(
            "SELECT p.* FROM intent_predictions p JOIN context_snapshots s ON s.id=p.snapshot_id JOIN turns t ON t.id=s.turn_id WHERE t.conversation_id=?",
          )
          .all(cid) as unknown as ExportPredictionRow[],
        behavior_events: c
          .prepare("SELECT * FROM behavior_events WHERE conversation_id=?")
          .all(cid) as unknown as BehaviorEventRow[],
        feedback_events: c
          .prepare(
            "SELECT f.* FROM feedback_events f JOIN behavior_events b ON b.id=f.behavior_event_id WHERE b.conversation_id=?",
          )
          .all(cid) as Array<{ id: string; behavior_event_id: string; rating: number; created_at: string }>,
      };
    });
  }

  public async deleteConversation(cid: string): Promise<{ deleted: boolean }> {
    return this.sessions.runSession("conversation:" + cid, () => {
      this.db.transaction(
        (c) => {
          this.db.conversation(c, cid);
          c.prepare("DELETE FROM conversations WHERE id=?").run(cid);
          this.db.audit(c, uid(), "conversation_deleted", { tombstone: true });
        },
        { write: true, enforceBudget: false },
      );
      for(const [id,job] of this.lifecycles)if(job.cid===cid&&job.terminal)this.lifecycles.delete(id);
      const c = this.db.connect();
      try {
        c.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } finally {
        c.close();
      }
      return { deleted: true };
    });
  }

  public async listLocalModels(): Promise<ModelsRegistryResponse> {
    const provider = this.runtimeCfg.MODEL_PROVIDER;
    const activeOllama = this.runtimeCfg.OLLAMA_MODEL;
    const activeRel = this.runtimeCfg.MODEL_PATH;

    const { available, models } = await listOllamaModels(2000);
    const ollama = models.map((item) => ({
      ...item,
      active: provider === "ollama" && item.name === activeOllama,
    }));
    const gguf = listLocalGgufFiles(this.root, activeRel, provider === "gguf");

    return {
      ollama_available: available,
      ollama,
      gguf,
    };
  }

  public getConfig(): ConfigView {
    const provider = this.runtimeCfg.MODEL_PROVIDER;
    const activeName =
      provider === "ollama"
        ? this.runtimeCfg.OLLAMA_MODEL
        : path.basename(this.runtimeCfg.MODEL_PATH, path.extname(this.runtimeCfg.MODEL_PATH));
    return {
      ...structuredClone(this.runtimeCfg),
      active_model_name: activeName || "",
      backend: this.runtimeCfg.N_GPU_LAYERS === 0 ? "CPU" : "CUDA",
      config_hash: computeConfigHash(this.runtimeCfg),
      model_loaded: this.model.isLoaded,
      model_error: this.model.loadError,
      defaults: structuredClone(this.defaults),
    };
  }

  public async updateConfig(patch: Record<string, unknown>): Promise<ConfigUpdateResult> {
    return this.sessions.runExclusive(async () => {
      const before = structuredClone(this.runtimeCfg);
      const updated = mergeValidatedConfig(this.runtimeCfg, patch);
      const newHash = computeConfigHash(updated);
      this.db.transaction(
        (c) => {
          c.prepare("INSERT OR IGNORE INTO config_snapshots VALUES(?,?,?)").run(
            newHash,
            newHash,
            canonicalJson(updated),
          );
          this.db.audit(c, uid(), "runtime_config_updated", updated);
        },
        { write: true },
      );
      this.runtimeCfg = updated;
      this.configId = newHash;

      let modelReloaded = false;
      let reloadError: string | null = null;

      if (updated.MODEL_PROVIDER === "ollama") {
        const sameOllama =
          this.model instanceof OllamaModel &&
          this.model.modelName === updated.OLLAMA_MODEL &&
          this.model.isLoaded;
        if (sameOllama) {
          this.model.settings = structuredClone(updated);
          modelReloaded = false;
          reloadError = null;
        } else {
          if (this.model !== this.ggufModel) {
            this.model.close();
          }
          const om = new OllamaModel(updated.OLLAMA_MODEL, structuredClone(updated));
          await om.verify();
          this.model = om;
          modelReloaded = om.isLoaded;
          reloadError = om.loadError;
        }
      } else {
        const reloadKeys = ["MODEL_PROVIDER", "MODEL_PATH", "N_CTX", "N_THREADS", "N_GPU_LAYERS", "SEED"] as const;
        const needsReload =
          reloadKeys.some((k) => before[k] !== updated[k]) ||
          this.model !== this.ggufModel ||
          !this.model.isLoaded;
        if (!needsReload) {
          this.model.settings = structuredClone(updated);
          modelReloaded = false;
          reloadError = this.model.loadError;
        } else {
          if (this.model !== this.ggufModel) {
            this.model.close();
          }
          const gm = new LocalGgufModel(this.root, structuredClone(updated));
          this.ggufModel = gm;
          this.model = gm;
          modelReloaded = gm.isLoaded;
          reloadError = gm.loadError;
        }
      }

      return {
        config: this.getConfig(),
        model_reloaded: modelReloaded,
        reload_error: reloadError,
      };
    });
  }

  public async runtimePerformance(): Promise<RuntimePerformanceResponse> {
    const [running, gpus] = await Promise.all([runningOllamaModels(), sampleNvidia()]);
    const cfg = this.runtimeCfg;
    const rows = this.db.transaction(c => c.prepare("SELECT config_id,stage,metadata FROM model_runs ORDER BY rowid DESC LIMIT 2000").all() as {config_id:string;stage:string;metadata:string}[]);
    return {
      sampled_at: nowIso(), ollama_available:running.available, running:running.models, gpus,
      profiles:structuredClone([...PROFILES]), active_profile:activeProfile(cfg),
      active_config_id:this.configId, configured_vram_mib:cfg.MAX_VRAM_MIB,
      groups:performanceGroups(rows), recorded_call_limit:2000,
      scheduler:this.sessions.stats, inference_queue:this.inference.stats,
    };
  }

  public runtimeStats(): RuntimeStats {
    const dbStats = this.db.transaction((c) => {
      const convoCnt = (c.prepare("SELECT COUNT(*) as cnt FROM conversations").get() as { cnt: number }).cnt;
      const turnCnt = (c.prepare("SELECT COUNT(*) as cnt FROM turns").get() as { cnt: number }).cnt;
      const rows = c.prepare("SELECT metadata FROM model_runs").all() as Array<{ metadata: string }>;
      return { convoCnt, turnCnt, rows };
    });

    const latencies: number[] = [];
    const tpsValues: number[] = [];
    let peakRss: number | null = null;
    let peakVram: number | null = null;

    for (const row of dbStats.rows) {
      let meta: Record<string, unknown>;
      try {
        meta = JSON.parse(row.metadata) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (!meta || typeof meta !== "object") continue;
      if (typeof meta.latency_ms === "number" && Number.isFinite(meta.latency_ms)) {
        latencies.push(meta.latency_ms);
      }
      if (typeof meta.tokens_per_second_end_to_end === "number" && Number.isFinite(meta.tokens_per_second_end_to_end)) {
        tpsValues.push(meta.tokens_per_second_end_to_end);
      }
      if (typeof meta.peak_rss_bytes_sampled === "number" && Number.isFinite(meta.peak_rss_bytes_sampled)) {
        peakRss = Math.max(peakRss ?? 0, Math.floor(meta.peak_rss_bytes_sampled));
      }
      if (typeof meta.peak_vram_bytes_sampled === "number" && Number.isFinite(meta.peak_vram_bytes_sampled)) {
        peakVram = Math.max(peakVram ?? 0, Math.floor(meta.peak_vram_bytes_sampled));
      }
    }

    latencies.sort((a, b) => a - b);
    let p95Latency: number | null = null;
    if (latencies.length > 0) {
      const idx = Math.max(0, Math.min(latencies.length - 1, Math.ceil(0.95 * latencies.length) - 1));
      p95Latency = Number(latencies[idx].toFixed(3));
    }
    const avgTps =
      tpsValues.length > 0
        ? Number((tpsValues.reduce((a, b) => a + b, 0) / tpsValues.length).toFixed(3))
        : null;

    const provider = this.runtimeCfg.MODEL_PROVIDER;
    const loadMetrics = { ...(this.model.loadMetrics ?? {}) };
    let modelExists: boolean;
    let modelBytes: number | null;
    let activeName: string;

    if (provider === "ollama") {
      modelExists = this.model.isLoaded;
      modelBytes = typeof loadMetrics.size_bytes === "number" ? loadMetrics.size_bytes : null;
      activeName = this.runtimeCfg.OLLAMA_MODEL;
    } else {
      const modelFile = path.resolve(this.root, this.runtimeCfg.MODEL_PATH);
      modelExists = fs.existsSync(modelFile) && fs.statSync(modelFile).isFile();
      modelBytes = modelExists ? fs.statSync(modelFile).size : null;
      activeName = path.basename(this.runtimeCfg.MODEL_PATH, path.extname(this.runtimeCfg.MODEL_PATH));
    }

    return {
      conversation_count: dbStats.convoCnt,
      turn_count: dbStats.turnCnt,
      run_count: dbStats.rows.length,
      p95_latency_ms: p95Latency,
      avg_tokens_per_second: avgTps,
      peak_rss_bytes: peakRss,
      peak_vram_bytes: peakVram,
      load_metrics: loadMetrics,
      provider,
      active_model_name: activeName,
      model_loaded: this.model.isLoaded,
      model_error: this.model.loadError,
      active_model_path: provider === "ollama" ? `ollama://${activeName}` : this.runtimeCfg.MODEL_PATH,
      model_file_exists: modelExists,
      model_file_bytes: modelBytes,
      blocked_network_attempts: blockedAttempts(),
      ranking_version: "rank.v1",
      ranking_weights: normalizeWeights(this.runtimeCfg.ranking_weights),
      raw_ranking_weights: { ...this.runtimeCfg.ranking_weights },
      minimum_observations: this.runtimeCfg.min_observations,
      smoothing: this.runtimeCfg.smoothing,
      intent_threshold: this.runtimeCfg.intent_threshold,
      server_runtime: `Node.js ${process.version} · Fastify · node:sqlite`,
    };
  }

  public close(): void {
    this.model.close();
    if (this.ggufModel !== this.model) {
      this.ggufModel.close();
    }
  }
}
