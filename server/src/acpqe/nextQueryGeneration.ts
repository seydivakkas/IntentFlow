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
];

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

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      let system = fillLabels(SUGGESTIONS[1], allowedIntents);
      if (count !== 3) {
        system = system.replace("TAM ÜÇ", `TAM ${count}`);
        system += `\nÖNEMLİ: JSON dizisinde eksiksiz TAM ${count} nesne bulunmalıdır.`;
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
            : `Önceki biçim geçersizdi. Sadece tam ${count} nesneden oluşan geçerli JSON dizisi üret.`);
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
      return validateCandidates(
        strictJson(raw.text),
        snapshot,
        model,
        settings,
        "local_qwen",
        count,
        bannedIntents,
        bannedLabels,
      );
    } catch {
      continue;
    }
  }

  // Contextual Turkish fallback
  const topicWords = (snapshot.current_query.match(/\p{L}+/gu) ?? []).slice(0, 7);
  const topic = topicWords.join(" ");
  if (topic.length < 4 || FORBIDDEN_RE.test(topic)) {
    throw new PipelineError("NO_VALID_SUGGESTION_SET");
  }
  if (!/[çğıöşüÇĞİÖŞÜ]|\b(nedir|nasıl|anlat|örnek|için|ile)\b/i.test(snapshot.current_query)) {
    throw new PipelineError("NO_VALID_SUGGESTION_SET");
  }

  let items: Array<{ label: string; intent: IntentKey }>;
  if (count === 3 && bannedIntents.size === 0 && bannedLabels.length === 0) {
    items = (Object.entries(FALLBACK[1]) as Array<[IntentKey, string]>).map(([key, body]) => ({
      label: body.replace("{topic}", topic),
      intent: key,
    }));
  } else {
    const bannedLow = new Set(bannedLabels.map((x) => x.trim().toLowerCase()));
    items = [];
    for (const [key, body] of EXTRA_FALLBACKS) {
      if (bannedIntents.has(key)) continue;
      const candLabel = body.replace("{topic}", topic);
      if (bannedLow.has(candLabel.toLowerCase())) continue;
      items.push({ label: candLabel, intent: key });
      if (items.length === count) break;
    }
    if (items.length < count) {
      throw new PipelineError("NO_VALID_SUGGESTION_SET");
    }
  }

  return validateCandidates(
    items,
    snapshot,
    model,
    settings,
    "contextual_fallback:" + FALLBACK[0],
    count,
    bannedIntents,
    bannedLabels,
  );
}
