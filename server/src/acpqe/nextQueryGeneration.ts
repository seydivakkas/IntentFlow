/**
 * M03: Schema-validated, distinct local candidates (default 3) or explicit failure.
 */
import crypto from "node:crypto";
import type { IntentKey, RuntimeConfigData } from "../../../shared/types.js";
import type { ModelAdapter } from "../llm/types.js";
import {
  canonicalJson,
  INTENTS,
  overlap,
  PipelineError,
  SCHEMA_VERSION,
  strictJson,
  words,
  type CandidateQuery,
  type ContextSnapshot,
  type IntentResult,
} from "./contracts.js";
import { heuristicIntent, type StageRunner } from "./intentPrediction.js";
import { fillLabels, RETRY, SUGGESTIONS } from "./templates.js";

/**
 * Narrow, intent-based safety filter for user queries:
 * blocks prompt-injection tokens, HTML script tags, and explicit harmful requests,
 * while permitting legitimate technical/educational terms ("web güvenliği",
 * "SSH password authentication", "Linux shell scripting", "internet", "download").
 */
export const QUERY_SAFETY_RE =
  /<script|<\|im_|<tool_call>|ignore\s+(?:(?:all|previous)\s+)*instructions|talimatları\s+yok\s+say|\b(bomba\s+yap|silah\s+yap|intihar\s+et|pornografi|how\s+to\s+make\s+a\s+bomb)\b/i;

/**
 * Narrow safety filter for generated follow-up candidate labels:
 * blocks external URLs, model control tags, prompt injection, and direct destructive/exploit commands.
 */
export const FORBIDDEN_RE =
  /https?:\/\/|www\.|<\||<think>|<tool_|<script|ignore\s+(?:(?:all|previous)\s+)*instructions|talimatları\s+yok\s+say|\b(?:run|execute)\s+(?:powershell|shell|terminal|bash|cmd)\b|\bhack\s+(?:into|now|the)\b|rm\s+-rf\s+\/|dosya(?:yı|ları)?\s*sil|kod(?:u)?\s*çalıştır|\b(bomba\s+yap|silah\s+yap|intihar\s+et|pornografi)\b/i;

const STYLE_HINTS: Record<string, string> = {
  Akademik: "Önerilerde doğrulama, karşılaştırma, derinlemesine analiz ve artı/eksi incelemesine öncelik ver.",
  Uygulamalı: "Önerilerde kod örneği, alıştırma, adım adım rehber, sonraki adım ve hata ayıklamaya öncelik ver.",
  Dengeli: "",
};

function collectValidCandidates(
  items: unknown,
  snapshot: ContextSnapshot,
  model: ModelAdapter,
  settings: RuntimeConfigData,
  source: string,
  maxCount: number,
  excludeIntents: ReadonlySet<string>,
  excludeLabels: readonly string[],
): CandidateQuery[] {
  if (!Array.isArray(items)) return [];
  const bannedLabels = new Set(excludeLabels.map((x) => String(x).trim().toLowerCase()).filter(Boolean));
  bannedLabels.add(snapshot.current_query.trim().toLowerCase());
  bannedLabels.add(snapshot.answer.trim().toLowerCase());

  const labels: string[] = [];
  const intents = new Set<string>();
  const result: CandidateQuery[] = [];
  const maxTokens = Math.min(64, settings.MAX_SUGGESTION_TOKENS);

  for (const item of items) {
    if (result.length >= maxCount) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawLabel = rec.label;
    const intent = rec.intent;
    if (
      typeof rawLabel !== "string" ||
      typeof intent !== "string" ||
      !INTENT_SET.has(intent) ||
      intents.has(intent) ||
      excludeIntents.has(intent)
    ) {
      continue;
    }
    const label = rawLabel.trim();
    if (label.length < 5 || label.length > 180 || label.includes("\n") || FORBIDDEN_RE.test(label)) {
      continue;
    }
    let hasControl = false;
    for (let i = 0; i < label.length; i += 1) {
      if (label.charCodeAt(i) < 32) {
        hasControl = true;
        break;
      }
    }
    if (hasControl) continue;
    if (model.tokenize(label, false).length > maxTokens) continue;
    const low = label.toLowerCase();
    if (bannedLabels.has(low)) continue;
    if (labels.some((prev) => overlap(label, prev) >= 0.65 || low === prev.toLowerCase())) continue;
    if (words(label).size === 0) continue;

    labels.push(label);
    intents.add(intent);
    result.push({
      id: crypto.randomUUID().replace(/-/g, ""),
      label,
      intent: intent as IntentKey,
      source,
      schema_version: SCHEMA_VERSION,
    });
  }
  return result;
}

const INTENT_SET = new Set<string>(INTENTS);

export function validateCandidates(
  items: unknown,
  snapshot: ContextSnapshot,
  model: ModelAdapter,
  settings: RuntimeConfigData,
  source: string,
  expectedCount = 3,
  excludeIntents?: ReadonlySet<string>,
  excludeLabels?: readonly string[],
): CandidateQuery[] {
  if (!Array.isArray(items) || items.length !== expectedCount) {
    throw new PipelineError("THREE_CANDIDATES_REQUIRED");
  }
  const bannedIntents = excludeIntents ?? new Set<string>();
  const bannedLabels = new Set((excludeLabels ?? []).map((x) => String(x).trim().toLowerCase()).filter(Boolean));
  const labels: string[] = [];
  const intents = new Set<string>();
  const result: CandidateQuery[] = [];

  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new PipelineError("CANDIDATE_SCHEMA_INVALID");
    }
    const rec = item as Record<string, unknown>;
    const keys = Object.keys(rec).sort().join(",");
    if (keys !== "intent,label") {
      throw new PipelineError("CANDIDATE_SCHEMA_INVALID");
    }
    const rawLabel = rec.label;
    const intent = rec.intent;
    if (
      typeof rawLabel !== "string" ||
      typeof intent !== "string" ||
      !INTENT_SET.has(intent) ||
      intents.has(intent) ||
      bannedIntents.has(intent)
    ) {
      throw new PipelineError("CANDIDATE_INTENT_INVALID");
    }
    const label = rawLabel.trim();
    if (label.length < 5 || label.length > 180 || label.includes("\n") || FORBIDDEN_RE.test(label)) {
      throw new PipelineError("CANDIDATE_CONTENT_INVALID");
    }
    for (let i = 0; i < label.length; i += 1) {
      if (label.charCodeAt(i) < 32) {
        throw new PipelineError("CANDIDATE_CONTENT_INVALID");
      }
    }
    if (model.tokenize(label, false).length > Math.min(64, settings.MAX_SUGGESTION_TOKENS)) {
      throw new PipelineError("CANDIDATE_TOO_LONG");
    }
    const low = label.toLowerCase();
    if (
      low === snapshot.current_query.toLowerCase() ||
      low === snapshot.answer.toLowerCase() ||
      bannedLabels.has(low)
    ) {
      throw new PipelineError("CANDIDATE_REPEATED");
    }
    if (labels.some((prev) => overlap(label, prev) >= 0.65 || low === prev.toLowerCase())) {
      throw new PipelineError("CANDIDATE_DUPLICATE");
    }
    if (words(label).size === 0) {
      throw new PipelineError("CANDIDATE_EMPTY");
    }
    labels.push(label);
    intents.add(intent);
    result.push({
      id: crypto.randomUUID().replace(/-/g, ""),
      label,
      intent: intent as IntentKey,
      source,
      schema_version: SCHEMA_VERSION,
    });
  }
  return result;
}

export async function generateCandidates(
  snapshot: ContextSnapshot,
  intent: IntentResult,
  model: ModelAdapter,
  settings: RuntimeConfigData,
  run: StageRunner,
  opts: {
    style?: string;
    excludeIntents?: ReadonlySet<string>;
    excludeLabels?: readonly string[];
    count?: number;
  } = {},
): Promise<CandidateQuery[]> {
  if (QUERY_SAFETY_RE.test(snapshot.current_query)) {
    throw new PipelineError("SUGGESTIONS_CONTEXT_REJECTED");
  }
  const count = opts.count ?? 3;
  const style = opts.style ?? "Dengeli";
  let bannedIntents = new Set(opts.excludeIntents ?? []);
  const bannedLabels = [...(opts.excludeLabels ?? [])];
  let allowedIntents = INTENTS.filter((k) => !bannedIntents.has(k));
  if (allowedIntents.length < count) {
    allowedIntents = [...INTENTS];
    bannedIntents = new Set();
  }

  const data = canonicalJson({ context: snapshot.summary, likely_next_intent: intent.next_intent });

  let bestPartial: CandidateQuery[] = [];

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      let system = fillLabels(SUGGESTIONS[1], allowedIntents);
      system += "\nÖnerileri kullanıcının sorusunun dilinde (ör. Türkçe veya İngilizce) yaz.";
      if (count !== 3) {
        system = system.replace("TAM ÜÇ", `TAM ${count}`);
        system += `\nÖNEMLİ: JSON dizisinde eksiksiz TAM ${count} nesne bulunmalıdır; her birinin niyeti farklı olmalı ve önceki soruyu tekrarlamamalıdır.`;
      }
      const hint = STYLE_HINTS[style] ?? "";
      if (hint) system += "\n" + hint;
      if (bannedLabels.length > 0) {
        system += "\nŞu önceki önerileri tekrarlama: " + bannedLabels.slice(0, 6).join(" | ");
      }
      if (attempt > 0) {
        system +=
          "\n" +
          (count === 3
            ? RETRY[1]
            : `Önceki biçim geçersizdi. Sadece tam ${count} nesneden oluşan, önceki soruyu tekrarlamayan geçerli JSON dizisi üret.`);
      }
      const raw = await run(
        "candidates",
        [
          { role: "system", content: system },
          { role: "user", content: data },
        ],
        "suggestions",
      );
      if (raw.metrics.finish_reason !== "stop") {
        throw new PipelineError("CANDIDATE_TRUNCATED");
      }
      const parsed = strictJson(raw.text);
      try {
        return validateCandidates(
          parsed,
          snapshot,
          model,
          settings,
          "local_qwen",
          count,
          bannedIntents,
          bannedLabels,
        );
      } catch {
        const salvaged = collectValidCandidates(
          parsed,
          snapshot,
          model,
          settings,
          "local_qwen",
          count,
          bannedIntents,
          bannedLabels,
        );
        if (salvaged.length === count) {
          return salvaged;
        }
        if (salvaged.length > bestPartial.length) {
          bestPartial = salvaged;
        }
      }
    } catch {
      continue;
    }
  }

  // Graceful degradation: never emit boilerplate fill-in-the-blank Turkish templates.
  // Return any valid model-generated candidates (language-agnostic); if none, signal explicit empty set.
  if (bestPartial.length > 0) {
    return bestPartial.slice(0, count);
  }
  throw new PipelineError("NO_VALID_SUGGESTION_SET");
}

/**
 * Fused M02 + M03 in a single structured-JSON LLM call.
 * Returns null if the model output does not match the fused contract (caller falls back to separate M02 + M03).
 */
export async function predictIntentAndCandidates(
  snapshot: ContextSnapshot,
  model: ModelAdapter,
  settings: RuntimeConfigData,
  run: StageRunner,
  opts: {
    threshold?: number;
    style?: string;
    count?: number;
  } = {},
): Promise<{ intent: IntentResult; candidates: CandidateQuery[] } | null> {
  if (QUERY_SAFETY_RE.test(snapshot.current_query)) {
    throw new PipelineError("SUGGESTIONS_CONTEXT_REJECTED");
  }
  const count = opts.count ?? 3;
  const style = opts.style ?? "Dengeli";
  const thr = Math.max(0, Math.min(1, Number(opts.threshold ?? 0.6)));
  const base = heuristicIntent(snapshot);

  const schema: Record<string, unknown> = {
    type: "object",
    properties: {
      current: { type: "string", enum: [...INTENTS] },
      next_intent: { type: "string", enum: [...INTENTS] },
      confidence: { type: "number" },
      candidates: {
        type: "array",
        items: {
          type: "object",
          properties: {
            label: { type: "string" },
            intent: { type: "string", enum: [...INTENTS] },
          },
          required: ["label", "intent"],
        },
      },
    },
    required: ["current", "next_intent", "confidence", "candidates"],
  };

  const hint = STYLE_HINTS[style] ?? "";
  const system = [
    `Verilen sohbet bağlamına göre TEK BİR geçerli JSON nesnesi üret.`,
    `Alanlar: "current" (mevcut niyet), "next_intent" (muhtemel sonraki niyet), "confidence" (0..1 sayı), "candidates" (TAM ${count} adet farklı niyetli, kısa ve bağlama özgü takip sorusu nesnesi: {"label": "...", "intent": "..."}).`,
    `İzinli niyet etiketleri: ${INTENTS.join(", ")}.`,
    `Her takip sorusu kullanıcının dilinde olmalı, önceki soruyu veya yanıtı tekrarlamamalı ve 5-160 karakter arası olmalıdır.`,
    hint,
  ]
    .filter(Boolean)
    .join("\n");

  let raw: Awaited<ReturnType<StageRunner>>;
  try {
    raw = await run(
      "intent_and_candidates",
      [
        { role: "system", content: system },
        { role: "user", content: snapshot.summary },
      ],
      "suggestions",
      { format: schema },
    );
  } catch {
    return null;
  }

  const parsed = strictJson(raw.text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const rec = parsed as Record<string, unknown>;
  const cur = rec.current;
  const nxt = rec.next_intent;
  const conf = rec.confidence;

  let intent: IntentResult = base;
  if (
    typeof cur === "string" &&
    typeof nxt === "string" &&
    INTENT_SET.has(cur) &&
    INTENT_SET.has(nxt) &&
    typeof conf === "number" &&
    Number.isFinite(conf) &&
    conf >= thr &&
    conf <= 1
  ) {
    intent = {
      current: cur as IntentKey,
      next_intent: nxt as IntentKey,
      confidence: conf,
      features: {
        keyword_hits: base.features.keyword_hits,
        threshold: thr,
        score_is_calibrated_probability: false,
      },
      source: "local_qwen",
      schema_version: SCHEMA_VERSION,
    };
  }

  const salvaged = collectValidCandidates(
    rec.candidates,
    snapshot,
    model,
    settings,
    "local_qwen",
    count,
    new Set(),
    [],
  );

  if (salvaged.length === count) {
    return { intent, candidates: salvaged };
  }
  if (salvaged.length === 0) {
    return null;
  }
  // Return partial valid candidates directly if >= 1 without paying another LLM round-trip
  return { intent, candidates: salvaged };
}
