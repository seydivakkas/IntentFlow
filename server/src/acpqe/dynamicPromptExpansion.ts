/**
 * M05: Deterministic expansion of a selected candidate with Context Fidelity Shield injection.
 */
import type { RuntimeConfigData } from "../../../shared/types.js";
import type { ModelAdapter } from "../llm/types.js";
import { clipTokens } from "./contextIntelligence.js";
import {
  digest,
  INTENT_LABELS,
  PipelineError,
  SCHEMA_VERSION,
  type CandidateQuery,
  type ContextSnapshot,
  type ExpandedPrompt,
} from "./contracts.js";
import { EXPAND, FORMATS } from "./templates.js";

function cleanInjectedTerms(terms?: readonly string[]): string[] {
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const term of terms ?? []) {
    const item = String(term ?? "").split(/\s+/).filter(Boolean).join(" ").trim();
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(item);
  }
  return clean;
}

function formatShield(terms: string[]): string {
  if (terms.length === 0) return "";
  return "\nKISITLAR & SADAKAT KALKANI:\n" + terms.map((t) => `- ${t}`).join("\n");
}

function renderExpand(label: string, context: string, intentLabel: string, format: string): string {
  return EXPAND[1]
    .replace("{label}", label)
    .replace("{context}", context)
    .replace("{intent}", intentLabel)
    .replace("{format}", format);
}

export function expandPrompt(
  candidate: CandidateQuery,
  snapshot: ContextSnapshot,
  model: ModelAdapter,
  settings: RuntimeConfigData,
  opts: {
    outputFormat?: string | null;
    injectedTerms?: readonly string[];
  } = {},
): ExpandedPrompt {
  const cap = settings.MAX_PROMPT_TOKENS;
  const fmt =
    typeof opts.outputFormat === "string" && opts.outputFormat.trim()
      ? opts.outputFormat.trim()
      : FORMATS[candidate.intent];
  const tokenize = (t: string, s = false): number[] => model.tokenize(t, s);

  const baseFixed = renderExpand(candidate.label, "", INTENT_LABELS[candidate.intent], fmt);
  const baseFixedTokens = tokenize(baseFixed, false).length;
  if (baseFixedTokens >= cap) {
    throw new PipelineError("EXPANSION_FIXED_BUDGET_EXCEEDED");
  }

  let shieldTerms = cleanInjectedTerms(opts.injectedTerms);
  let shieldSuffix = formatShield(shieldTerms);
  while (shieldTerms.length > 0 && tokenize(baseFixed + shieldSuffix, false).length >= cap) {
    if (shieldTerms.length > 1) {
      shieldTerms.pop();
      shieldSuffix = formatShield(shieldTerms);
    } else {
      const avail = cap - baseFixedTokens - tokenize("\nKISITLAR & SADAKAT KALKANI:\n- ", false).length - 1;
      if (avail <= 0) {
        shieldTerms = [];
        shieldSuffix = "";
      } else {
        const clipped = clipTokens(shieldTerms[0], tokenize, avail).trim();
        shieldTerms = clipped ? [clipped] : [];
        shieldSuffix = formatShield(shieldTerms);
        if (tokenize(baseFixed + shieldSuffix, false).length >= cap) {
          shieldTerms = [];
          shieldSuffix = "";
        }
      }
    }
  }

  const fixedTokens = tokenize(baseFixed + shieldSuffix, false).length;
  let excerpt = clipTokens(snapshot.summary, tokenize, Math.max(0, cap - fixedTokens));

  while (true) {
    const text = renderExpand(candidate.label, excerpt, INTENT_LABELS[candidate.intent], fmt) + shieldSuffix;
    const count = tokenize(text, false).length;
    if (count <= cap) {
      return {
        text,
        template_version: EXPAND[0],
        template_hash: digest(EXPAND[1]),
        input_hash: snapshot.input_hash,
        prompt_hash: digest(text),
        token_count: count,
        schema_version: SCHEMA_VERSION,
      };
    }
    if (excerpt.length > 0) {
      excerpt = excerpt.slice(0, Math.floor(excerpt.length / 2));
    } else if (shieldTerms.length > 0) {
      shieldTerms.pop();
      shieldSuffix = formatShield(shieldTerms);
    } else {
      throw new PipelineError("EXPANSION_TOKEN_LIMIT");
    }
  }
}
