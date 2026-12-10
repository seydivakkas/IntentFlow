/**
 * M06: Consent-scoped behavioral event statistics. No model training, no global profiling.
 */
import { INTENTS, PipelineError, SCHEMA_VERSION, type BehaviorEvent, type CandidateQuery } from "./contracts.js";

const VALID_EVENTS = new Set(["impression", "click", "like", "dislike"]);
const INTENT_SET = new Set<string>(INTENTS);

export function createBehaviorEvent(
  candidate: CandidateQuery,
  kind: BehaviorEvent["event_type"],
  epoch: number,
): BehaviorEvent {
  if (!VALID_EVENTS.has(kind) || !INTENT_SET.has(candidate.intent)) {
    throw new PipelineError("INVALID_BEHAVIOR_EVENT");
  }
  return {
    candidate_id: candidate.id,
    event_type: kind,
    intent: candidate.intent,
    epoch,
    schema_version: SCHEMA_VERSION,
  };
}

export function summarizeBehavior(
  events: Array<{ intent: string; event_type: string }>,
): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {};
  const fieldMap: Record<string, string> = {
    impression: "impressions",
    click: "clicks",
    like: "likes",
    dislike: "dislikes",
  };
  for (const row of events) {
    if (!VALID_EVENTS.has(row.event_type) || !INTENT_SET.has(row.intent)) continue;
    if (!result[row.intent]) {
      result[row.intent] = { impressions: 0, clicks: 0, likes: 0, dislikes: 0 };
    }
    result[row.intent][fieldMap[row.event_type]] += 1;
  }
  return result;
}
