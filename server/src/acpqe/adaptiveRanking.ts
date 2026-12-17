/**
 * M04: Deterministic local scoring. No candidate creation or mutation.
 */
import type { RankingWeights } from "../../../shared/types.js";
import {
  overlap,
  PipelineError,
  SCHEMA_VERSION,
  type CandidateQuery,
  type ContextSnapshot,
  type IntentResult,
  type RankedSuggestion,
} from "./contracts.js";

export const DEFAULT_WEIGHTS: RankingWeights = {
  relevance: 0.3,
  intent_affinity: 0.25,
  learned: 0.35,
  novelty: 0.1,
};

const STYLE_PREFERRED: Record<string, ReadonlySet<string>> = {
  Akademik: new Set(["verify", "compare", "expand", "deep_dive", "tradeoff"]),
  Uygulamalı: new Set(["practice", "next_step", "code_example", "step_by_step", "debug"]),
  Dengeli: new Set(["practice", "compare", "summarize", "clarify"]),
};

export function normalizeWeights(raw?: Partial<RankingWeights> | null): RankingWeights {
  const src = raw ?? DEFAULT_WEIGHTS;
  const vals: RankingWeights = {
    relevance: Math.max(0, Number(src.relevance ?? 0)),
    intent_affinity: Math.max(0, Number(src.intent_affinity ?? 0)),
    learned: Math.max(0, Number(src.learned ?? 0)),
    novelty: Math.max(0, Number(src.novelty ?? 0)),
  };
  const total = vals.relevance + vals.intent_affinity + vals.learned + vals.novelty;
  if (total <= 0) {
    throw new PipelineError("INVALID_RANKING_WEIGHTS");
  }
  return {
    relevance: vals.relevance / total,
    intent_affinity: vals.intent_affinity / total,
    learned: vals.learned / total,
    novelty: vals.novelty / total,
  };
}

export function rankSuggestions(
  candidates: CandidateQuery[],
  snapshot: ContextSnapshot,
  intent: IntentResult,
  stats: Record<string, Record<string, number>>,
  opts: {
    weights?: RankingWeights;
    minObservations?: number;
    smoothing?: number;
    style?: string;
    pinnedIds?: ReadonlySet<string>;
  } = {},
): RankedSuggestion[] {
  const distinctIntents = new Set(candidates.map((c) => c.intent));
  if (candidates.length < 1 || candidates.length > 5 || distinctIntents.size !== candidates.length) {
    throw new PipelineError("RANK_REQUIRES_DISTINCT_CANDIDATES");
  }
  const w = normalizeWeights(opts.weights);
  const minObs = Math.max(1, Math.floor(opts.minObservations ?? 3));
  const smooth = Math.max(1, Math.floor(opts.smoothing ?? 4));
  const pinned = opts.pinnedIds ?? new Set<string>();
  const style = opts.style ?? "Dengeli";
  const styleSet = STYLE_PREFERRED[style] ?? STYLE_PREFERRED.Dengeli;

  const scored = candidates.map((c) => {
    const counts = stats[c.intent] ?? {};
    const impressions = counts.impressions ?? 0;
    const clicks = counts.clicks ?? 0;
    const likes = counts.likes ?? 0;
    const dislikes = counts.dislikes ?? 0;
    const n = impressions + likes + dislikes;
    const prior = 0.5;
    let learned = n >= minObs ? (clicks + likes + smooth / 2) / (n + smooth) : prior;
    learned = Math.max(0, Math.min(1, learned));

    const relevance = overlap(c.label, `${snapshot.current_query} ${snapshot.answer}`);
    const affinity = c.intent === intent.next_intent ? intent.confidence : 0.25;
    const novelty = 1 - overlap(c.label, snapshot.current_query);

    const contributions: RankingWeights = {
      relevance: Number((w.relevance * relevance).toFixed(6)),
      intent_affinity: Number((w.intent_affinity * affinity).toFixed(6)),
      learned: Number((w.learned * learned).toFixed(6)),
      novelty: Number((w.novelty * novelty).toFixed(6)),
    };
    const score = Number(
      Math.max(
        0,
        Math.min(
          1,
          contributions.relevance + contributions.intent_affinity + contributions.learned + contributions.novelty,
        ),
      ).toFixed(6),
    );
    const isPinned = pinned.has(c.id);
    let reason: string;
    if (isPinned) {
      reason = "Sabitlendi";
    } else if (n >= minObs && learned > 0.6) {
      reason = "Geçmiş tercihinize göre yükseldi";
    } else if (c.intent === intent.next_intent) {
      reason = "Niyet geçişi eşleşti";
    } else if (styleSet.has(c.intent)) {
      reason = `${style} strateji önceliği`;
    } else {
      reason = "Bağlama göre önerildi";
    }

    return {
      score,
      candidate: c,
      features: {
        relevance,
        intent_affinity: affinity,
        learned,
        novelty,
        contributions,
        reason,
        pinned: isPinned,
        observations: n,
        counts,
        weights_version: "rank.v1",
        weights: { ...w },
        minimum_observations: minObs,
        smoothing: smooth,
      },
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.candidate.intent !== b.candidate.intent) return a.candidate.intent.localeCompare(b.candidate.intent);
    return a.candidate.label.toLowerCase().localeCompare(b.candidate.label.toLowerCase());
  });

  return scored.map((row, idx) => ({
    candidate: row.candidate,
    score: row.score,
    rank: idx + 1,
    features: row.features,
    schema_version: SCHEMA_VERSION,
  }));
}
