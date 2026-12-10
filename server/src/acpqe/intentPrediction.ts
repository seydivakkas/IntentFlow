/**
 * M02: Closed 24-category taxonomy, bounded local inference, explicit heuristic fallback.
 */
import type { IntentKey } from "../../../shared/types.js";
import type { ChatMessage, GenerationResult } from "../llm/types.js";
import { INTENTS, SCHEMA_VERSION, strictJson, words, type ContextSnapshot, type IntentResult } from "./contracts.js";
import { fillLabels, INTENT } from "./templates.js";

const CUES: Record<IntentKey, readonly string[]> = {
  clarify: ["nedir", "açıkla", "anlamadım", "ne", "explain", "what"],
  summarize: ["özetle", "özet", "summarize", "summary"],
  compare: ["karşılaştır", "fark", "compare", "versus"],
  transform: ["çevir", "dönüştür", "rewrite", "translate", "tablo"],
  verify: ["doğrula", "kontrol", "verify", "check"],
  expand: ["detay", "ayrıntı", "genişlet", "detail"],
  next_step: ["sonraki", "devam", "next"],
  alternative: ["alternatif", "başka", "alternative"],
  practice: ["örnek", "çöz", "alıştırma", "example", "practice"],
  debug: ["hata", "bug", "debug", "exception", "traceback"],
  optimize: ["optimize", "hızlandır", "performans", "yavaş", "verimli"],
  code_example: ["kod", "code", "snippet", "fonksiyon", "implement"],
  architecture: ["mimari", "architecture", "tasarım", "katman", "yapı"],
  tradeoff: ["artı", "eksi", "avantaj", "dezavantaj", "tradeoff"],
  edge_cases: ["sınır", "edge", "uç", "istisna", "boş"],
  test_cases: ["test", "unittest", "senaryo", "pytest", "doğrulama"],
  security: ["güvenlik", "security", "xss", "sql", "zafiyet", "auth"],
  step_by_step: ["adım", "rehber", "nasıl", "kurulum", "guide"],
  deep_dive: ["derin", "iç", "mekanizma", "neden", "teori"],
  real_world: ["gerçek", "prod", "üretim", "vaka", "senaryo"],
  analogy: ["benzetme", "analoji", "basitçe", "günlük", "metafor"],
  checklist: ["liste", "checklist", "madde", "hazırlık"],
  troubleshoot: ["çalışmıyor", "açılmıyor", "sorun", "neden", "fix"],
  refactor: ["refactor", "temizle", "düzenle", "okunabilir", "sadeleştir"],
};

const NEXT_INTENT: Record<IntentKey, IntentKey> = {
  clarify: "practice",
  practice: "verify",
  summarize: "expand",
  compare: "tradeoff",
  transform: "verify",
  verify: "next_step",
  expand: "deep_dive",
  next_step: "checklist",
  alternative: "compare",
  debug: "test_cases",
  optimize: "tradeoff",
  code_example: "edge_cases",
  architecture: "security",
  tradeoff: "next_step",
  edge_cases: "test_cases",
  test_cases: "verify",
  security: "checklist",
  step_by_step: "practice",
  deep_dive: "real_world",
  real_world: "architecture",
  analogy: "clarify",
  checklist: "verify",
  troubleshoot: "debug",
  refactor: "test_cases",
};

const INTENT_SET = new Set<string>(INTENTS);

export function heuristicIntent(snapshot: ContextSnapshot): IntentResult {
  const tokens = words(snapshot.current_query);
  const hits: Record<string, number> = {};
  let best: IntentKey = INTENTS[0];
  let bestCount = -1;

  for (const key of INTENTS) {
    let c = 0;
    for (const cue of CUES[key]) {
      if (tokens.has(cue)) c += 1;
    }
    hits[key] = c;
    if (c > bestCount) {
      bestCount = c;
      best = key;
    }
  }

  return {
    current: best,
    next_intent: NEXT_INTENT[best],
    confidence: bestCount > 0 ? 0.55 : 0.3,
    features: { keyword_hits: hits, fallback: true },
    source: "heuristic",
    schema_version: SCHEMA_VERSION,
  };
}

export type StageRunner = (
  stage: string,
  messages: ChatMessage[],
  purpose: "answer" | "suggestions" | "expanded_prompt",
) => Promise<GenerationResult>;

export async function predictIntent(
  snapshot: ContextSnapshot,
  run: StageRunner,
  threshold = 0.6,
): Promise<IntentResult> {
  const base = heuristicIntent(snapshot);
  try {
    const raw = await run(
      "intent",
      [
        { role: "system", content: fillLabels(INTENT[1], INTENTS) },
        { role: "user", content: snapshot.summary },
      ],
      "suggestions",
    );
    if (raw.metrics.finish_reason !== "stop") {
      return base;
    }
    const value = strictJson(raw.text);
    return validateIntentValue(snapshot, value, threshold);
  } catch {
    return base;
  }
}

/** Validate M02 data independently from the transport used to generate it. */
export function validateIntentValue(snapshot: ContextSnapshot, value: unknown, threshold = 0.6): IntentResult {
  const base = heuristicIntent(snapshot);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return base;
  }
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort().join(",");
  if (keys !== "confidence,current,next_intent") {
    return base;
  }
  const cur = rec.current;
  const nxt = rec.next_intent;
  const conf = rec.confidence;
  if (
    typeof cur !== "string" ||
    typeof nxt !== "string" ||
    !INTENT_SET.has(cur) ||
    !INTENT_SET.has(nxt) ||
    typeof conf !== "number" ||
    !Number.isFinite(conf) ||
    conf < 0 ||
    conf > 1
  ) {
    return base;
  }
  const thr = Math.max(0, Math.min(1, Number(threshold)));
  if (conf < thr) {
    return base;
  }
  return {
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
