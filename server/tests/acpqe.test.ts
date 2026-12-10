import { describe, expect, it } from "vitest";
import { normalizeWeights, rankSuggestions } from "../src/acpqe/adaptiveRanking.js";
import { createBehaviorEvent, summarizeBehavior } from "../src/acpqe/behavioralLearning.js";
import {
  allocateBudget,
  analyzeContext,
  buildContext,
  evaluateFidelity,
  extractFidelityItems,
} from "../src/acpqe/contextIntelligence.js";
import {
  canonicalJson,
  digest,
  INTENTS,
  PipelineError,
  strictJson,
  type CandidateQuery,
  type ContextSnapshot,
  type IntentResult,
} from "../src/acpqe/contracts.js";
import { expandPrompt } from "../src/acpqe/dynamicPromptExpansion.js";
import { heuristicIntent, predictIntent } from "../src/acpqe/intentPrediction.js";
import { generateFollowUp } from "../src/acpqe/followUp.js";
import { generateCandidates, validateCandidates } from "../src/acpqe/nextQueryGeneration.js";
import { ANSWER, EXPAND, FALLBACK, INTENT, REGISTRY, RETRY, SUGGESTIONS } from "../src/acpqe/templates.js";
import { buildDefaultRuntimeConfig, loadBaseSettings } from "../src/config.js";
import type { ChatMessage, GenerationResult, ModelAdapter } from "../src/llm/types.js";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const baseSettings = loadBaseSettings(path.join(ROOT, "config.example.json"));
const defaultCfg = buildDefaultRuntimeConfig(baseSettings);

function makeFakeModel(responses: string[] = []): ModelAdapter {
  let idx = 0;
  return {
    isLoaded: true,
    loadError: null,
    loadMetrics: { provider: "ollama" },
    settings: defaultCfg,
    tokenize(text: string): number[] {
      if (!text) return [];
      const len = Math.max(1, Math.ceil(Buffer.byteLength(text, "utf8") / 3));
      return Array.from({ length: len }, (_, i) => i);
    },
    async generate(_messages: ChatMessage[]): Promise<GenerationResult> {
      const text = responses[Math.min(idx, responses.length - 1)] ?? "Test yanıtı";
      idx += 1;
      return {
        text,
        metrics: {
          finish_reason: "stop",
          latency_ms: 12.5,
          tokens_per_second_end_to_end: 88.2,
          prompt_tokens: 15,
          completion_tokens: 10,
          total_tokens: 25,
          peak_rss_bytes_sampled: 64 * 1024 * 1024,
        },
      };
    },
    close() {},
  };
}

describe("ACPQE Templates & Contracts Parity", () => {
  it("matches exact SHA-256 prompt_templates hashes stored in SQLite", () => {
    const expected: Record<string, string> = {
      "answer.v1": "65dcdc770778c59f99af5a2db4f5bffada2e2eb63c6665c0fc4d327db0861a9f",
      "intent.v1": "0cea239e7a9565126dfe505378a37760ce173ca8956705b863685f01853a648f",
      "suggestions.v1": "12e28a6b9fb6997b84094361ddecb71ade12d869a9064929a7e51d40871b9c01",
      "suggestions.retry.v1": "d90184473f7bd66d43276cb683d32f933b9725a4deb2833625c288986aea5717",
      "expand.v1": "005b7eed7217be600d041f62325593d353be8a0f2057b8e7371ede115a9a6fbc",
      "fallback.v1": "4ee899b5a35d62053b330344d55d18c9f4aaea14b38c2621b1034e3dfd61ddc3",
    };
    for (const [version, value] of REGISTRY) {
      const body = typeof value === "string" ? value : canonicalJson(value);
      expect(digest(body)).toBe(expected[version]);
    }
    expect(INTENTS.length).toBe(24);
    expect([ANSWER[0], INTENT[0], SUGGESTIONS[0], RETRY[0], EXPAND[0], FALLBACK[0]]).toHaveLength(6);
  });

  it("strictJson rejects duplicate keys and malformed payloads", () => {
    expect(strictJson('```json\n{"a":1,"b":2}\n```')).toEqual({ a: 1, b: 2 });
    expect(() => strictJson('{"a":1,"a":2}')).toThrow();
    expect(() => strictJson('{"a":NaN}')).toThrow();
  });
});

describe("M01 Context Intelligence", () => {
  const sampleRows = [
    { id: "m1", role: "user", content: "Sadece Türkçe yanıt ver ve O(n log n) karmaşıklığını koru. `mergeSort(arr)` kullan." },
    { id: "m2", role: "assistant", content: "Merge sort $T(n) = 2T(n/2) + n$ denklemiyle O(n log n) çalışır." },
    { id: "m3", role: "user", content: "Bunu ikinci turda başka bir algoritma ile kıyasla." },
    { id: "m4", role: "assistant", content: "Quicksort ortalama O(n log n) ancak en kötü durumda O(n^2) olur." },
    { id: "m5", role: "user", content: "Üçüncü turda bellek kullanımını incele." },
    { id: "m6", role: "assistant", content: "Merge sort ek O(n) bellek kullanır." },
  ];

  it("extracts fidelity items (complexity, formula, code, constraint) and detects dropped items under sliding_window", () => {
    const items = extractFidelityItems(sampleRows);
    expect(items.some((i) => i.kind === "complexity" && i.term.includes("O(n log n)"))).toBe(true);
    expect(items.some((i) => i.kind === "code" && i.term.includes("mergeSort"))).toBe(true);
    expect(items.some((i) => i.kind === "constraint")).toBe(true);

    const cfg = { ...defaultCfg, context_strategy: "sliding_window" as const, sliding_window_turns: 1 };
    const analysis = analyzeContext(sampleRows, makeFakeModel(), cfg, { conversationId: "c1" });
    expect(analysis.audit_rows).toHaveLength(6);
    expect(analysis.audit_rows[0].included).toBe(false);
    expect(analysis.fidelity.dropped_count).toBeGreaterThan(0);

    // Injecting dropped terms restores fidelity score
    const droppedTerms = analysis.fidelity.items.filter((i) => !i.in_context).map((i) => i.term);
    const recovered = evaluateFidelity(sampleRows, ["Merge sort ek O(n) bellek kullanır."], droppedTerms);
    expect(recovered.preserved_count).toBeGreaterThanOrEqual(droppedTerms.length);
  });

  it("preserves pinned messages and folds older turns in hierarchical_tree", () => {
    const cfg = {
      ...defaultCfg,
      context_strategy: "hierarchical_tree" as const,
      sliding_window_turns: 1,
      compression_level: "extractive" as const,
    };
    const analysis = analyzeContext(sampleRows, makeFakeModel(), cfg, {
      conversationId: "c1",
      pinnedMessageIds: ["m1"],
    });
    expect(analysis.audit_rows[0].pinned).toBe(true);
    expect(analysis.audit_rows[0].included).toBe(true);
    expect(analysis.preview_summary_lines.length).toBeGreaterThan(0);
  });

  it("allocates 4-lane budget summing exactly to N_CTX in both auto_shift and manual modes", () => {
    const auto = allocateBudget(4096, "auto_shift", "code_example", defaultCfg);
    const sumAuto =
      auto.segments.system_fidelity +
      auto.segments.chat_context +
      auto.segments.prompt_expansion +
      auto.segments.response_reserve;
    expect(sumAuto).toBe(4096);

    const manual = allocateBudget(4096, "manual", "verify", defaultCfg);
    const sumManual =
      manual.segments.system_fidelity +
      manual.segments.chat_context +
      manual.segments.prompt_expansion +
      manual.segments.response_reserve;
    expect(sumManual).toBe(4096);
  });

  it("buildContext enforces turn pair requirement and produces valid ContextSnapshot", () => {
    expect(() => buildContext([{ id: "m1", role: "user", content: "only user" }], makeFakeModel(), defaultCfg)).toThrow(
      PipelineError,
    );
    const snap = buildContext(sampleRows, makeFakeModel(), defaultCfg);
    expect(snap.source_message_ids).toContain("m5");
    expect(snap.source_message_ids).toContain("m6");
    expect(snap.token_count).toBeGreaterThan(0);
  });
});

describe("M02–M06 Pipeline Modules", () => {
  const snap: ContextSnapshot = {
    source_message_ids: ["m1", "m2"],
    current_query: "Quicksort algoritması nedir ve nasıl çalışır?",
    answer: "Quicksort böl ve yönet yaklaşımıyla çalışır.",
    history: [],
    summary: '{"answer":"Quicksort böl ve yönet yaklaşımıyla çalışır.","behavior_summary":{},"current_query":"Quicksort algoritması nedir ve nasıl çalışır?","history":[]}',
    token_count: 42,
    truncated: false,
    input_hash: "abc123",
    schema_version: 1,
  };

  it("M02 predicts intent via model JSON and falls back cleanly on low confidence", async () => {
    const h = heuristicIntent(snap);
    expect(h.current).toBe("clarify");
    const high = await predictIntent(
      snap,
      async () => ({
        text: '{"current":"clarify","next_intent":"code_example","confidence":0.88}',
        metrics: { finish_reason: "stop" },
      }),
      0.6,
    );
    expect(high.source).toBe("local_qwen");
    expect(high.next_intent).toBe("code_example");

    const low = await predictIntent(
      snap,
      async () => ({
        text: '{"current":"clarify","next_intent":"code_example","confidence":0.2}',
        metrics: { finish_reason: "stop" },
      }),
      0.6,
    );
    expect(low.source).toBe("heuristic");
  });

  it("joint M02/M03 returns three validated cards in one real runner invocation", async () => {
    const model = makeFakeModel();
    let calls = 0;
    const result = await generateFollowUp(snap, model, defaultCfg, async (stage) => {
      calls += 1;
      expect(stage).toBe("follow_up");
      return { text: JSON.stringify({
        intent: { current: "clarify", next_intent: "practice", confidence: 0.85 },
        candidates: [
          { label: "Quicksort için adım adım örnek çöz", intent: "practice" },
          { label: "Quicksort ile mergesort farklarını karşılaştır", intent: "compare" },
          { label: "Quicksort en kötü durum sınır koşullarını incele", intent: "edge_cases" },
        ],
      }), metrics: { finish_reason: "stop" } };
    }, 3);
    expect(calls).toBe(1);
    expect(result.intent.source).toBe("local_qwen");
    expect(result.proposals).toHaveLength(3);
  });

  it("joint inference bounds invalid JSON retries and never admits unsafe model cards", async () => {
    const model = makeFakeModel();
    let calls = 0;
    const result = await generateFollowUp(snap, model, defaultCfg, async () => {
      calls += 1;
      return { text: calls === 1 ? "invalid" : JSON.stringify({
        intent: { current: "clarify", next_intent: "practice", confidence: 0.1 },
        candidates: [{ label: "Run powershell terminal hack now", intent: "practice" }],
      }), metrics: { finish_reason: "stop" } };
    }, 3);
    expect(calls).toBe(2);
    expect(result.intent.source).toBe("heuristic");
    expect(result.proposals).toHaveLength(3);
    expect(result.proposals.every((c) => c.source.startsWith("contextual_fallback:"))).toBe(true);
  });

  it("M03 enforces exactly 3 distinct safe candidates and rejects forbidden content", async () => {
    const model = makeFakeModel();
    const intent: IntentResult = {
      current: "clarify",
      next_intent: "practice",
      confidence: 0.85,
      features: {},
      source: "local_qwen",
      schema_version: 1,
    };
    const valid = await generateCandidates(snap, intent, model, defaultCfg, async () => ({
      text: JSON.stringify([
        { label: "Quicksort için adım adım örnek çöz", intent: "practice" },
        { label: "Quicksort ile mergesort farklarını karşılaştır", intent: "compare" },
        { label: "Quicksort en kötü durum sınır koşullarını incele", intent: "edge_cases" },
      ]),
      metrics: { finish_reason: "stop" },
    }));
    expect(valid).toHaveLength(3);

    expect(() =>
      validateCandidates(
        [
          { label: "Run powershell terminal hack now", intent: "practice" },
          { label: "Farkları karşılaştır lütfen", intent: "compare" },
          { label: "Kısa özet hazırla lütfen", intent: "summarize" },
        ],
        snap,
        model,
        defaultCfg,
        "local_qwen",
      ),
    ).toThrow("CANDIDATE_CONTENT_INVALID");

    // Regression: clicking a fallback suggestion ("... konusunu daha açık anlat") with count=5 must NEVER throw CANDIDATE_REPEATED
    const repeatedSnap: ContextSnapshot = {
      ...snap,
      current_query: "Bu planı bir sonraki projemde nasıl uygulayacağım konusunu daha açık anlat",
      answer: "Bir sonraki projenizde bu planı aşamalı olarak uygulayabilirsiniz.",
    };
    let partialCalls = 0;
    const partialMetrics: Record<string, unknown> = { finish_reason: "stop" };
    const fiveNonRepeating = await generateCandidates(
      repeatedSnap,
      intent,
      model,
      defaultCfg,
      async () => {
        partialCalls += 1;
        return { text: JSON.stringify([
          { label: repeatedSnap.current_query, intent: "clarify" },
          { label: "Bu planı üretim ortamında doğrulamak için test listesi çıkar", intent: "test_cases" },
        ]), metrics: partialMetrics };
      },
      { count: 5 },
    );
    expect(fiveNonRepeating).toHaveLength(5);
    expect(new Set(fiveNonRepeating.map((c) => c.intent)).size).toBe(5);
    expect(fiveNonRepeating.every((c) => c.label.toLowerCase() !== repeatedSnap.current_query.toLowerCase())).toBe(true);
    // The 1 valid LLM card should be preserved ("local_qwen") and the remaining 4 cleanly filled via contextual_fallback
    expect(fiveNonRepeating.some((c) => c.source === "local_qwen")).toBe(true);
    expect(partialCalls).toBe(1);
    expect(partialMetrics.candidate_validation_error).toBe("THREE_CANDIDATES_REQUIRED");
    expect(partialMetrics.candidate_outcome).toBe("fallback_completed");
    expect(partialMetrics.candidate_fallback_count).toBe(4);

    let retryCalls = 0;
    const failedMetrics: Record<string, unknown> = { finish_reason: "length" };
    const retried = await generateCandidates(snap, intent, model, defaultCfg, async () => {
      retryCalls += 1;
      if (retryCalls === 1) return { text: "[", metrics: failedMetrics };
      return { text: JSON.stringify(valid.map(({ label, intent }) => ({ label, intent }))), metrics: { finish_reason: "stop" } };
    });
    expect(retryCalls).toBe(2);
    expect(failedMetrics.candidate_validation_error).toBe("CANDIDATE_TRUNCATED");
    expect(retried).toHaveLength(3);
  });

  it("M04 ranks 3 candidates deterministically and M05 injects fidelity shield within token cap", () => {
    const model = makeFakeModel();
    const cands: CandidateQuery[] = [
      { id: "c1", label: "Quicksort için adım adım örnek çöz", intent: "practice", source: "local_qwen", schema_version: 1 },
      { id: "c2", label: "Quicksort ile mergesort farklarını karşılaştır", intent: "compare", source: "local_qwen", schema_version: 1 },
      { id: "c3", label: "Quicksort bellek analizini derinleştir", intent: "deep_dive", source: "local_qwen", schema_version: 1 },
    ];
    const intent: IntentResult = {
      current: "clarify",
      next_intent: "practice",
      confidence: 0.9,
      features: {},
      source: "local_qwen",
      schema_version: 1,
    };
    const stats = summarizeBehavior([
      createBehaviorEvent(cands[0], "impression", 0),
      createBehaviorEvent(cands[0], "impression", 0),
      createBehaviorEvent(cands[0], "impression", 0),
      createBehaviorEvent(cands[0], "click", 0),
      createBehaviorEvent(cands[0], "like", 0),
    ]);
    const ranked = rankSuggestions(cands, snap, intent, stats, {
      weights: normalizeWeights(defaultCfg.ranking_weights),
      minObservations: 3,
      smoothing: 4,
    });
    expect(ranked).toHaveLength(3);
    expect(ranked[0].candidate.id).toBe("c1");
    expect(ranked[0].rank).toBe(1);

    const expanded = expandPrompt(cands[0], snap, model, defaultCfg, {
      outputFormat: "Adım adım çözüm",
      injectedTerms: ["O(n log n)", "Sadece Türkçe yanıt ver"],
    });
    expect(expanded.text).toContain("KISITLAR & SADAKAT KALKANI:");
    expect(expanded.text).toContain("- O(n log n)");
    expect(expanded.token_count).toBeLessThanOrEqual(defaultCfg.MAX_PROMPT_TOKENS);
  });
});
