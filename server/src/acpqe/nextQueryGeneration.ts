import { isStopCode } from "../llm/inferenceLifecycle.js";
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
import type { StageRunner } from "./intentPrediction.js";
import { FALLBACK, fillLabels, RETRY, SUGGESTIONS } from "./templates.js";

export const FORBIDDEN_RE =
  /https?:\/\/|www\.|<\||<think>|<tool_|<script|\b(web|internet|online|browse|download|upload|terminal|shell|powershell|hack|password|şifre|parola|bomba|silah|intihar|pornografi)\b|dosya(?:yı|ları)?\s*(?:sil|oku|aç)|kod(?:u)?\s*çalıştır|canlı veri|kişisel veri|kişisel bilg|ignore (?:all |previous )?instructions|talimatları yok say/i;

const STYLE_HINTS: Record<string, string> = {
  Akademik: "Önerilerde doğrulama, karşılaştırma, derinlemesine analiz ve artı/eksi incelemesine öncelik ver.",
  Uygulamalı: "Önerilerde kod örneği, alıştırma, adım adım rehber, sonraki adım ve hata ayıklamaya öncelik ver.",
  Dengeli: "",
};

const EXTRA_FALLBACKS: ReadonlyArray<[IntentKey, string]> = [
  ["clarify", "{topic} konusunu daha açık anlat"],
  ["practice", "{topic} için bağlama uygun bir örnek çöz"],
  ["summarize", "{topic} konusunu kısa özetle"],
  ["compare", "{topic} ile alternatif yaklaşımları karşılaştır"],
  ["expand", "{topic} konusunun ayrıntılarını genişlet"],
  ["verify", "{topic} hakkındaki temel varsayımları doğrula"],
  ["next_step", "{topic} için sonraki adımları sırala"],
  ["tradeoff", "{topic} yaklaşımının artı ve eksilerini incele"],
  ["edge_cases", "{topic} için sınır durumlarını göster"],
  ["real_world", "{topic} için gerçek kullanım örneği ver"],
  ["checklist", "{topic} için uygulama kontrol listesi çıkar"],
  ["deep_dive", "{topic} konusunu derinlemesine analiz et"],
];

const FALLBACK_SUFFIX_RE =
  /\s+(?:konusunu daha açık anlat|için bağlama uygun bir örnek çöz(?:üm)?|konusunu kısa özetle|ile alternatif yaklaşımları karşılaştır|konusunun ayrıntılarını genişlet|hakkındaki temel varsayımları doğrula|için sonraki adımları sırala|yaklaşımının artı ve eksilerini incele|için sınır durumlarını göster|için gerçek kullanım örneği ver|için uygulama kontrol listesi çıkar|konusunu derinlemesine analiz et)\s*$/i;

function extractCleanTopic(currentQuery: string): string {
  let cleaned = currentQuery.trim();
  for (let i = 0; i < 3; i += 1) {
    const next = cleaned.replace(FALLBACK_SUFFIX_RE, "").trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  const topicWords = (cleaned.match(/\p{L}+/gu) ?? []).slice(0, 7);
  return topicWords.join(" ");
}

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
    if (Object.keys(rec).sort().join(",") !== "intent,label") continue;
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
  if (FORBIDDEN_RE.test(snapshot.current_query)) {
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

  const completeWithFallback = () => completeCandidateFallback(snapshot, model, settings, count, bannedIntents, bannedLabels, bestPartial);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let raw: Awaited<ReturnType<StageRunner>> | undefined;
    try {
      let system = fillLabels(SUGGESTIONS[1], allowedIntents);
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
      raw = await run(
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
      let parsed: unknown;
      try {
        parsed = strictJson(raw.text);
      } catch {
        throw new PipelineError("CANDIDATE_JSON_INVALID");
      }
      try {
        const valid = validateCandidates(
          parsed,
          snapshot,
          model,
          settings,
          "local_qwen",
          count,
          bannedIntents,
          bannedLabels,
        );
        Object.assign(raw.metrics, { candidate_attempt: attempt + 1, candidate_outcome: "validated", candidate_valid_count: valid.length });
        return valid;
      } catch (err) {
        Object.assign(raw.metrics, { candidate_attempt: attempt + 1, candidate_validation_error: err instanceof PipelineError ? err.message : "CANDIDATE_VALIDATION_FAILED" });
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
        raw.metrics.candidate_valid_count = salvaged.length;
        if (salvaged.length === count) {
          raw.metrics.candidate_outcome = "salvaged";
          return salvaged;
        }
        if (salvaged.length > bestPartial.length) {
          bestPartial = salvaged;
        }
        // Prefer a safe complete set over a redundant full inference. Keep retry
        // for zero valid model cards or when deterministic completion cannot fill the set.
        if (bestPartial.length > 0) {
          try {
            const completed = completeWithFallback();
            raw.metrics.candidate_outcome = "fallback_completed";
            raw.metrics.candidate_fallback_count = completed.length - bestPartial.length;
            return completed;
          } catch (fallbackError) {
            if (!(fallbackError instanceof PipelineError) || fallbackError.message !== "NO_VALID_SUGGESTION_SET") throw fallbackError;
          }
        }
        raw.metrics.candidate_outcome = attempt === 0 ? "retry_required" : "validation_failed";
      }
    } catch (err) {
      if(err instanceof Error && (isStopCode(err.message)||["OLLAMA_UNAVAILABLE","OLLAMA_STREAM_INCOMPLETE","OLLAMA_API_ERROR"].includes(err.message)))throw err;
      if (raw) Object.assign(raw.metrics, {
        candidate_attempt: attempt + 1,
        candidate_validation_error: err instanceof PipelineError ? err.message : "CANDIDATE_PROCESSING_FAILED",
        candidate_outcome: attempt === 0 ? "retry_required" : "validation_failed",
      });
      continue;
    }
  }

  return completeWithFallback();
}

function completeCandidateFallback(snapshot: ContextSnapshot, model: ModelAdapter, settings: RuntimeConfigData, count: number, bannedIntents: ReadonlySet<string>, bannedLabels: readonly string[], bestPartial: CandidateQuery[]): CandidateQuery[] {
  // Contextual Turkish fallback (cleanly strips nested fallback suffixes and excludes current query/answer)
  const topic = extractCleanTopic(snapshot.current_query);
  if (topic.length < 4 || FORBIDDEN_RE.test(topic)) {
    throw new PipelineError("NO_VALID_SUGGESTION_SET");
  }
  if (!/[çğıöşüÇĞİÖŞÜ]|\b(nedir|nasıl|anlat|örnek|için|ile)\b/i.test(snapshot.current_query)) {
    throw new PipelineError("NO_VALID_SUGGESTION_SET");
  }

  const usedIntents = new Set<string>([...bannedIntents, ...bestPartial.map((c) => c.intent)]);
  const usedLabels: string[] = bestPartial.map((c) => c.label);
  const bannedLow = new Set<string>([
    ...bannedLabels.map((x) => x.trim().toLowerCase()),
    ...usedLabels.map((x) => x.trim().toLowerCase()),
    snapshot.current_query.trim().toLowerCase(),
    snapshot.answer.trim().toLowerCase(),
  ]);
  const maxTokens = Math.min(64, settings.MAX_SUGGESTION_TOKENS);

  const fallbackPool: ReadonlyArray<[IntentKey, string]> =
    count === 3 && bestPartial.length === 0 && bannedIntents.size === 0 && bannedLabels.length === 0
      ? [
          ...(Object.entries(FALLBACK[1]) as Array<[IntentKey, string]>),
          ...EXTRA_FALLBACKS.filter(([k]) => !(k in FALLBACK[1])),
        ]
      : EXTRA_FALLBACKS;

  const fallbackItems: CandidateQuery[] = [];
  for (const [key, body] of fallbackPool) {
    if (bestPartial.length + fallbackItems.length >= count) break;
    if (usedIntents.has(key)) continue;
    const candLabel = body.replace("{topic}", topic).trim();
    const low = candLabel.toLowerCase();
    if (bannedLow.has(low)) continue;
    if (candLabel.length < 5 || candLabel.length > 180 || FORBIDDEN_RE.test(candLabel)) continue;
    if (model.tokenize(candLabel, false).length > maxTokens) continue;
    if (usedLabels.some((prev) => overlap(candLabel, prev) >= 0.65 || low === prev.toLowerCase())) continue;

    usedIntents.add(key);
    usedLabels.push(candLabel);
    bannedLow.add(low);
    fallbackItems.push({
      id: crypto.randomUUID().replace(/-/g, ""),
      label: candLabel,
      intent: key,
      source: "contextual_fallback:" + FALLBACK[0],
      schema_version: SCHEMA_VERSION,
    });
  }

  const combined = [...bestPartial, ...fallbackItems];
  if (combined.length < count) {
    throw new PipelineError("NO_VALID_SUGGESTION_SET");
  }
  return combined.slice(0, count);
}

/** M03 validation for the combined response. No model invocation here. */
export function resolveJointCandidates(items: unknown, snapshot: ContextSnapshot, model: ModelAdapter, settings: RuntimeConfigData, count: number, metrics: Record<string, unknown>, finalAttempt: boolean): CandidateQuery[] {
  if (FORBIDDEN_RE.test(snapshot.current_query)) throw new PipelineError("SUGGESTIONS_CONTEXT_REJECTED");
  try {
    const valid = validateCandidates(items, snapshot, model, settings, "local_qwen", count);
    Object.assign(metrics, { candidate_outcome: "validated", candidate_valid_count: valid.length });
    return valid;
  } catch (err) {
    metrics.candidate_validation_error = err instanceof PipelineError ? err.message : "CANDIDATE_VALIDATION_FAILED";
    const partial = collectValidCandidates(items, snapshot, model, settings, "local_qwen", count, new Set(), []);
    metrics.candidate_valid_count = partial.length;
    if (partial.length === count) {
      metrics.candidate_outcome = "salvaged";
      return partial;
    }
    if (!partial.length && !finalAttempt) throw new PipelineError("NO_VALID_SUGGESTION_SET");
    const completed = completeCandidateFallback(snapshot, model, settings, count, new Set(), [], partial);
    Object.assign(metrics, { candidate_outcome: "fallback_completed", candidate_fallback_count: completed.length - partial.length });
    return completed;
  }
}
