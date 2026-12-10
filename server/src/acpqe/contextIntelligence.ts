/**
 * M01: Bounded context snapshots, 4 context strategies, adaptive compression,
 * lossless protection locks, Context Fidelity Guard, and 4-lane Adaptive Budget Allocation.
 */
import {
  DEFAULT_BUDGET_PROFILE,
  INTENT_BUDGET_PROFILES,
  VALID_BUDGET_MODES,
  VALID_COMPRESSIONS,
  VALID_STRATEGIES,
  type BudgetAllocation,
  type BudgetMode,
  type CompressionLevel,
  type ContextAnalysisResponse,
  type ContextAuditRow,
  type ContextStrategy,
  type FidelityItem,
  type FidelityReport,
  type RuntimeConfigData,
} from "../../../shared/types.js";
import { fallbackTokenize } from "../llm/ollama.js";
import type { ModelAdapter } from "../llm/types.js";
import { canonicalJson, digest, overlap, PipelineError, SCHEMA_VERSION, type ContextSnapshot } from "./contracts.js";

const FENCED_CODE_RE = /```[A-Za-z0-9_+-]*\s*\n?([\s\S]*?)```/g;
const INLINE_CODE_RE = /(?<!`)`([^`\n]{2,80})`(?!`)/g;
const BLOCK_MATH_RE = /\$\$([^$]{1,200}?)\$\$/g;
const INLINE_MATH_RE = /(?<!\$)\$([^$\n]{1,120}?)\$(?!\$)/g;
const MATH_CONTENT_RE = /[A-Za-z=+\-*/^_\\()<>≤≥≈]/;
const COMPLEXITY_RE =
  /(?<![A-Za-z0-9_])([OΘΩ]\(\s*[A-Za-z0-9_+\-*/^.,\s|!]{1,36}\s*\)|[oω]\(\s*(?=[^()\n]*(?:log|[nmkve1^]))[A-Za-z0-9_+\-*/^.,\s|!]{1,36}\s*\))/g;
const MATH_ATOM = "(?:[A-Za-z][A-Za-z0-9_]*(?:\\([^()\\n]{1,20}\\))?|\\d+(?:\\.\\d+)?|\\([^()\\n]{1,20}\\))";
const EQUATION_RE = new RegExp(
  `(?<![A-Za-z0-9_$])([A-Za-z][A-Za-z0-9_]*(?:\\([^()\\n]{1,16}\\))?\\s*(?:=|<=|>=|!=|≈|≤|≥)\\s*${MATH_ATOM}(?:\\s*[+\\-*/^]\\s*${MATH_ATOM})*)(?=$|[\\s,.;:!?])`,
  "g",
);
const EQUATION_SIGNAL_RE = /[+\-*/^]|[A-Za-z]\(|\d/;
const CONSTRAINT_PREFIX_RE =
  /^(?:sadece|yalnızca|yalnizca|en fazla|en az|must|only|without|at most|at least|do not|don't|never|strictly)$/i;
const CONSTRAINT_KW_RE =
  /\b(?:sadece|yalnızca|yalnizca|en fazla|en az|olmadan|kullanma|kullanmadan|türkçe|turkce|json|must|only|without|at most|at least|do not|don't|never|strictly)\b/i;
const SENTENCE_SPLIT_RE = /(?<=[.!?;])\s+|\n+/;

export type TokenizeFn = (text: string, special?: boolean) => number[];

export interface SimpleRow {
  id: string;
  role: string;
  content: string;
}

function resolveTokenizer(model: ModelAdapter | null | undefined): TokenizeFn {
  if (!model || typeof model.tokenize !== "function" || !model.isLoaded) {
    return (t) => fallbackTokenize(t);
  }
  return (text: string, special = false) => {
    try {
      return model.tokenize(text, special);
    } catch {
      return fallbackTokenize(text);
    }
  };
}

function countTokens(text: string, tokenize: TokenizeFn): number {
  if (!text) return 0;
  return tokenize(text, false).length;
}

function normTerm(term: string): string {
  return String(term ?? "").split(/\s+/).filter(Boolean).join(" ").trim().toLowerCase();
}

export function clipTokens(text: string, tokenize: TokenizeFn, cap: number): string {
  if (cap <= 0) return "";
  if (tokenize(text, false).length <= cap) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (tokenize(text.slice(0, mid), false).length <= cap) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  let value = text.slice(0, lo);
  while (value && tokenize(value, false).length > cap) {
    value = value.slice(0, -1);
  }
  return value;
}

export function allocateBudget(
  nCtx: number,
  mode: string = "auto_shift",
  intent: string | null = null,
  cfg?: Partial<RuntimeConfigData> | null,
): BudgetAllocation {
  const total = Math.max(256, Math.floor(nCtx));
  const cleanMode: BudgetMode = (VALID_BUDGET_MODES as readonly string[]).includes(mode)
    ? (mode as BudgetMode)
    : "auto_shift";
  const intentKey = String(intent ?? "").trim();

  let segments: BudgetAllocation["segments"];
  if (cleanMode === "manual") {
    const maxCtx = Math.floor(cfg?.MAX_CONTEXT_TOKENS ?? Math.floor(total * 0.75));
    const maxPrompt = Math.floor(cfg?.MAX_PROMPT_TOKENS ?? Math.floor(total * 0.25));
    const maxResp = Math.floor(cfg?.MAX_RESPONSE_TOKENS ?? Math.floor(total * 0.125));

    const resp = Math.max(0, Math.min(total, maxResp));
    const rem = Math.max(0, total - resp);
    const ctxEff = Math.max(0, Math.min(rem, maxCtx));
    const sysFid = Math.max(0, rem - ctxEff);
    const promptExp = Math.max(0, Math.min(ctxEff, maxPrompt));
    let chatCtx = Math.max(0, ctxEff - promptExp);
    const diff = total - (sysFid + chatCtx + promptExp + resp);
    chatCtx = Math.max(0, chatCtx + diff);
    segments = {
      system_fidelity: sysFid,
      chat_context: chatCtx,
      prompt_expansion: promptExp,
      response_reserve: resp,
    };
  } else {
    const [rSys, rChat, rExp] = INTENT_BUDGET_PROFILES[intentKey] ?? DEFAULT_BUDGET_PROFILE;
    const sysFid = Math.round((total * rSys) / 100);
    let chatCtx = Math.round((total * rChat) / 100);
    const promptExp = Math.round((total * rExp) / 100);
    let resp = total - sysFid - chatCtx - promptExp;
    if (resp < 0) {
      chatCtx = Math.max(0, chatCtx + resp);
      resp = total - sysFid - chatCtx - promptExp;
    }
    segments = {
      system_fidelity: sysFid,
      chat_context: chatCtx,
      prompt_expansion: promptExp,
      response_reserve: resp,
    };
  }

  return {
    mode: cleanMode,
    intent: intentKey,
    n_ctx: total,
    segments,
    percentages: {
      system_fidelity: Number(((100 * segments.system_fidelity) / total).toFixed(1)),
      chat_context: Number(((100 * segments.chat_context) / total).toFixed(1)),
      prompt_expansion: Number(((100 * segments.prompt_expansion) / total).toFixed(1)),
      response_reserve: Number(((100 * segments.response_reserve) / total).toFixed(1)),
    },
  };
}

function extractLockedSpans(text: string, lockFormulas: boolean, lockCode: boolean): string[] {
  const spans: string[] = [];
  const seen = new Set<string>();
  const add = (val: string): void => {
    const clean = val.split(/\s+/).filter(Boolean).join(" ").trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      spans.push(clean);
    }
  };

  let masked = text;
  if (lockCode) {
    for (const m of text.matchAll(FENCED_CODE_RE)) add(m[0].trim());
    for (const m of text.matchAll(INLINE_CODE_RE)) add(m[0].trim());
    masked = masked.replace(FENCED_CODE_RE, " ").replace(INLINE_CODE_RE, " ");
  }
  if (lockFormulas) {
    for (const m of text.matchAll(COMPLEXITY_RE)) add(m[1]);
    for (const m of text.matchAll(BLOCK_MATH_RE)) {
      if (MATH_CONTENT_RE.test(m[1])) add(m[0].trim());
    }
    for (const m of text.matchAll(INLINE_MATH_RE)) {
      if (MATH_CONTENT_RE.test(m[1])) add(m[0].trim());
    }
    const eqSource = masked.replace(INLINE_MATH_RE, " ").replace(BLOCK_MATH_RE, " ");
    for (const m of eqSource.matchAll(EQUATION_RE)) {
      const cand = m[1].trim().replace(/[.,;:]+$/, "");
      if (EQUATION_SIGNAL_RE.test(cand) && cand.split(/\s+/).length <= 8) {
        add(cand);
      }
    }
  }
  return spans;
}

export function extractFidelityItems(rows: SimpleRow[]): Array<{
  term: string;
  kind: FidelityItem["kind"];
  source_message_id: string;
}> {
  const items: Array<{ term: string; kind: FidelityItem["kind"]; source_message_id: string }> = [];
  const seen = new Set<string>();

  const add = (term: string, kind: FidelityItem["kind"], msgId: string): void => {
    const clean = String(term ?? "").split(/\s+/).filter(Boolean).join(" ").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ term: clean, kind, source_message_id: msgId });
  };

  for (const row of rows) {
    const content = String(row.content ?? "");
    const msgId = String(row.id ?? "");
    const role = String(row.role ?? "user");
    if (!content.trim()) continue;

    for (const m of content.matchAll(COMPLEXITY_RE)) add(m[1], "complexity", msgId);
    for (const m of content.matchAll(BLOCK_MATH_RE)) {
      if (MATH_CONTENT_RE.test(m[1])) add(m[0], "formula", msgId);
    }
    for (const m of content.matchAll(INLINE_MATH_RE)) {
      if (MATH_CONTENT_RE.test(m[1])) add(m[0], "formula", msgId);
    }
    for (const m of content.matchAll(FENCED_CODE_RE)) {
      const body = m[1].trim();
      const firstLine = body.split(/\r?\n/).find((ln) => ln.trim())?.trim() ?? "";
      if (firstLine) add(firstLine.slice(0, 64), "code", msgId);
    }
    for (const m of content.matchAll(INLINE_CODE_RE)) {
      const inner = m[1].trim();
      if (inner) add(inner, "code", msgId);
    }

    const stripped = content
      .replace(FENCED_CODE_RE, " ")
      .replace(INLINE_CODE_RE, " ")
      .replace(BLOCK_MATH_RE, " ")
      .replace(INLINE_MATH_RE, " ");
    for (const m of stripped.matchAll(EQUATION_RE)) {
      const cand = m[1].trim().replace(/[.,;:]+$/, "");
      if (EQUATION_SIGNAL_RE.test(cand) && cand.split(/\s+/).length <= 8) {
        add(cand, "formula", msgId);
      }
    }

    if (role === "user") {
      const prose = content.replace(FENCED_CODE_RE, "\n");
      for (const clause of prose.split(/[.!?;,\n]+/)) {
        const kwMatch = CONSTRAINT_KW_RE.exec(clause);
        if (!kwMatch || kwMatch.index === undefined) continue;
        let start = kwMatch.index;
        if (!CONSTRAINT_PREFIX_RE.test(kwMatch[0])) {
          const before = clause.slice(0, kwMatch.index);
          if (!before.includes("$") && !before.includes("`")) {
            const wordMatches = [...before.matchAll(/\S+/g)];
            if (wordMatches.length >= 2) {
              start = wordMatches[wordMatches.length - 2].index ?? kwMatch.index;
            } else if (wordMatches.length === 1) {
              start = wordMatches[0].index ?? kwMatch.index;
            }
          }
        }
        let rawSlice = clause.slice(start).trim();
        if (rawSlice.includes("$")) rawSlice = rawSlice.split("$", 1)[0].trim();
        if (rawSlice.includes("`")) rawSlice = rawSlice.split("`", 1)[0].trim();
        const c = rawSlice.split(/\s+/).filter(Boolean).join(" ").trim();
        if (c.length >= 4) {
          let snippet = c.slice(0, 72).trimEnd();
          if (c.length > 72 && snippet.includes(" ")) {
            snippet = snippet.slice(0, snippet.lastIndexOf(" "));
          }
          add(snippet, "constraint", msgId);
        }
      }
    }
  }
  return items;
}

export function evaluateFidelity(
  rows: SimpleRow[],
  includedTexts: string[],
  injectedTerms?: readonly string[],
): FidelityReport {
  const extracted = extractFidelityItems(rows);
  const ctxNorm = normTerm(includedTexts.join(" "));
  const injectedNorm = new Set((injectedTerms ?? []).map((t) => normTerm(t)).filter(Boolean));

  const evaluated: FidelityItem[] = [];
  let preserved = 0;
  for (const item of extracted) {
    const key = normTerm(item.term);
    const inCtx = Boolean(key && ctxNorm.includes(key));
    const isInjected = Boolean(key && injectedNorm.has(key));
    if (inCtx || isInjected) preserved += 1;
    evaluated.push({
      term: item.term,
      kind: item.kind,
      in_context: inCtx,
      injected: isInjected,
      source_message_id: item.source_message_id,
    });
  }
  const total = evaluated.length;
  const dropped = total - preserved;
  const scorePct = total === 0 ? 100.0 : Number(((100 * preserved) / total).toFixed(1));
  return {
    score_pct: scorePct,
    total_items: total,
    preserved_count: preserved,
    dropped_count: dropped,
    items: evaluated,
  };
}

function compressText(
  text: string,
  level: CompressionLevel,
  lockFormulas: boolean,
  lockCode: boolean,
): { text: string; compressed: boolean } {
  const clean = String(text ?? "").trim();
  if ((level !== "extractive" && level !== "abstractive") || !clean) {
    return { text: clean, compressed: false };
  }
  const locked = extractLockedSpans(clean, lockFormulas, lockCode);
  const sentences = clean.split(SENTENCE_SPLIT_RE).map((s) => s.trim()).filter(Boolean);

  let result: string;
  if (level === "extractive") {
    if (sentences.length <= 1 && clean.length <= 60) {
      return { text: clean, compressed: false };
    }
    const scored = sentences.map((sent, idx) => {
      let sc = 0;
      if (idx === 0) sc += 0.4;
      if (
        new RegExp(COMPLEXITY_RE.source).test(sent) ||
        new RegExp(INLINE_MATH_RE.source).test(sent) ||
        new RegExp(BLOCK_MATH_RE.source).test(sent)
      ) {
        sc += 0.6;
      }
      if (new RegExp(INLINE_CODE_RE.source).test(sent) || sent.includes("```")) sc += 0.5;
      if (CONSTRAINT_KW_RE.test(sent)) sc += 0.45;
      if (/\d/.test(sent)) sc += 0.15;
      return { sc, idx, sent };
    });
    const keepN = sentences.length > 1 ? Math.max(1, Math.min(2, Math.floor((sentences.length + 1) / 2))) : 1;
    const picked = [...scored]
      .sort((a, b) => (b.sc !== a.sc ? b.sc - a.sc : a.idx - b.idx))
      .slice(0, keepN)
      .sort((a, b) => a.idx - b.idx);
    let body = picked.map((p) => p.sent).join(" ");
    if (sentences.length === 1 && body.length > 60) {
      const wList = body.split(/\s+/);
      const cut = Math.max(6, Math.floor(wList.length / 2));
      body = wList.slice(0, cut).join(" ").replace(/[,;:]+$/, "") + "...";
    }
    result = `[Anahtar] ${body}`;
  } else {
    if (clean.length <= 36 && sentences.length <= 1) {
      return { text: clean, compressed: false };
    }
    const firstSent = sentences[0] ?? clean;
    const wList = firstSent.split(/\s+/);
    let core = wList.slice(0, 10).join(" ").replace(/[,;:.]+$/, "");
    if (wList.length > 10 || sentences.length > 1) core += "...";
    result = `[Sentez] ${core}`;
  }

  const missing = locked.filter((span) => !normTerm(result).includes(normTerm(span)));
  if (missing.length > 0) {
    result = `${result} | ${missing.join(" ; ")}`;
  }
  return { text: result, compressed: result !== clean };
}

function messageSemanticWeight(content: string, currentQuery: string, index: number, total: number): number {
  const ov = currentQuery ? overlap(content, currentQuery) : 0;
  let richness = 0;
  if (
    new RegExp(COMPLEXITY_RE.source).test(content) ||
    new RegExp(INLINE_MATH_RE.source).test(content) ||
    new RegExp(BLOCK_MATH_RE.source).test(content)
  ) {
    richness += 0.22;
  }
  if (new RegExp(INLINE_CODE_RE.source).test(content) || content.includes("```")) richness += 0.15;
  if (CONSTRAINT_KW_RE.test(content)) richness += 0.12;
  const recency = 0.25 * (index / Math.max(1, total - 1));
  return Number(Math.min(0.99, 0.2 + 0.45 * ov + richness + recency).toFixed(2));
}

function previewLine(text: string, limit = 120): string {
  const single = String(text ?? "").split(/\s+/).filter(Boolean).join(" ").trim();
  if (single.length <= limit) return single;
  return single.slice(0, limit - 1).trimEnd() + "…";
}

interface OlderEntry {
  role: string;
  content: string;
  id: string;
  source_ids?: string[];
}

interface ContextPlan {
  strategy: ContextStrategy;
  sliding_window_turns: number;
  compression_level: CompressionLevel;
  effective_compression: CompressionLevel;
  compression_triggered: boolean;
  fill_pct: number;
  compression_threshold_pct: number;
  locks: { formulas: boolean; code: boolean; pinned: boolean };
  pinned_message_ids: string[];
  injected_terms: string[];
  audit_rows: ContextAuditRow[];
  fidelity: FidelityReport;
  budget: BudgetAllocation;
  preview_summary_lines: string[];
  older_entries: OlderEntry[];
  any_excluded_or_compressed: boolean;
}

function planContext(
  rows: SimpleRow[],
  tokenize: TokenizeFn,
  cfg: RuntimeConfigData,
  opts: {
    intent?: string | null;
    pinnedMessageIds?: string[];
    injectedTerms?: string[];
  } = {},
): ContextPlan {
  const cleanStrategy: ContextStrategy = (VALID_STRATEGIES as readonly string[]).includes(cfg.context_strategy)
    ? cfg.context_strategy
    : "anchor_recent";
  const nTurns = Math.max(1, Math.min(20, Math.floor(cfg.sliding_window_turns ?? 4)));
  const cleanComp: CompressionLevel = (VALID_COMPRESSIONS as readonly string[]).includes(cfg.compression_level)
    ? cfg.compression_level
    : "none";
  const thresholdPct = Math.max(30, Math.min(95, Math.floor(cfg.compression_threshold_pct ?? 75)));
  const cleanBudgetMode: BudgetMode = (VALID_BUDGET_MODES as readonly string[]).includes(cfg.budget_mode)
    ? cfg.budget_mode
    : "auto_shift";
  const lockFormulas = Boolean(cfg.lock_formulas ?? true);
  const lockCode = Boolean(cfg.lock_code ?? true);
  const lockPinned = Boolean(cfg.lock_pinned ?? true);

  const pinnedList = Array.from(new Set((opts.pinnedMessageIds ?? []).map(String).filter(Boolean)));
  const pinnedSet = new Set(pinnedList);
  const injectedList = Array.from(
    new Set((opts.injectedTerms ?? []).map((t) => String(t).split(/\s+/).filter(Boolean).join(" ").trim()).filter(Boolean)),
  );

  const budget = allocateBudget(cfg.N_CTX, cleanBudgetMode, opts.intent ?? null, cfg);
  const chatLaneCap = Math.max(1, budget.segments.chat_context);

  const turnIndices: number[] = [];
  let curTurn = 0;
  for (const r of rows) {
    if (r.role === "user" || curTurn === 0) curTurn += 1;
    turnIndices.push(curTurn);
  }
  const totalTurns = turnIndices.length > 0 ? turnIndices[turnIndices.length - 1] : 0;

  let latestIndices = new Set<number>();
  let currentQuery = "";
  if (rows.length >= 2 && rows[rows.length - 2].role === "user" && rows[rows.length - 1].role === "assistant") {
    latestIndices = new Set([rows.length - 2, rows.length - 1]);
    currentQuery = rows[rows.length - 2].content;
  } else if (rows.length > 0) {
    latestIndices = new Set([rows.length - 1]);
    const lastUser = [...rows].reverse().find((r) => r.role === "user");
    currentQuery = lastUser ? lastUser.content : rows[rows.length - 1].content;
  }

  const msgTokens = rows.map((r) => countTokens(r.content, tokenize));
  const rawTokens = msgTokens.reduce((a, b) => a + b, 0);
  const fillPct = rows.length > 0 ? Number(Math.min(100, (100 * rawTokens) / chatLaneCap).toFixed(1)) : 0;
  const thresholdExceeded = rows.length > 0 && fillPct >= thresholdPct;

  let effectiveComp: CompressionLevel;
  let compressionTriggered: boolean;
  if (cleanComp === "none") {
    if (thresholdExceeded) {
      effectiveComp = "extractive";
      compressionTriggered = true;
    } else {
      effectiveComp = "none";
      compressionTriggered = false;
    }
  } else {
    effectiveComp = cleanComp;
    compressionTriggered = rows.length > 0;
  }

  const nRows = rows.length;
  const included = new Array<boolean>(nRows).fill(false);
  const compressed = new Array<boolean>(nRows).fill(false);
  const weights = new Array<number>(nRows).fill(0);
  const reasons = new Array<string>(nRows).fill("");
  const foldedNodeEntries: OlderEntry[] = [];
  const previewSummaryLines: string[] = [];
  const olderEntries: OlderEntry[] = [];

  if (cleanStrategy === "sliding_window") {
    const minTurn = Math.max(1, totalTurns - nTurns + 1);
    for (let i = 0; i < nRows; i += 1) {
      if (latestIndices.has(i)) {
        included[i] = true;
        weights[i] = 1.0;
        reasons[i] = "Güncel tur";
      } else if (pinnedSet.has(rows[i].id)) {
        included[i] = true;
        weights[i] = 1.0;
        reasons[i] = "Sabitli (Çıpa)";
      } else if (turnIndices[i] >= minTurn) {
        included[i] = true;
        const rec = (turnIndices[i] - minTurn + 1) / Math.max(1, nTurns);
        weights[i] = Number((0.55 + 0.35 * rec).toFixed(2));
        reasons[i] = `Kayan pencere (son ${nTurns} tur)`;
      } else {
        included[i] = false;
        weights[i] = Number(Math.max(0.05, 0.35 * (turnIndices[i] / Math.max(1, totalTurns))).toFixed(2));
        reasons[i] = "Pencere dışı (Sliding Window)";
      }
    }
  } else if (cleanStrategy === "anchor_recent") {
    const minTurn = Math.max(1, totalTurns - nTurns + 1);
    const firstUserIdx = rows.findIndex((r) => r.role === "user");
    const anchorIdx = firstUserIdx >= 0 ? firstUserIdx : rows.length > 0 ? 0 : -1;
    for (let i = 0; i < nRows; i += 1) {
      if (latestIndices.has(i)) {
        included[i] = true;
        weights[i] = 1.0;
        reasons[i] = "Güncel tur";
      } else if (pinnedSet.has(rows[i].id)) {
        included[i] = true;
        weights[i] = 1.0;
        reasons[i] = "Sabitli (Çıpa)";
      } else if (i === anchorIdx) {
        included[i] = true;
        weights[i] = 0.95;
        reasons[i] = "Çıpa (ilk soru)";
      } else if (turnIndices[i] >= minTurn) {
        included[i] = true;
        const rec = (turnIndices[i] - minTurn + 1) / Math.max(1, nTurns);
        weights[i] = Number((0.55 + 0.35 * rec).toFixed(2));
        reasons[i] = "Yakın pencere";
      } else {
        included[i] = false;
        weights[i] = Number(Math.max(0.08, 0.35 * (turnIndices[i] / Math.max(1, totalTurns))).toFixed(2));
        reasons[i] = "Orta geçmiş elendi";
      }
    }
  } else if (cleanStrategy === "semantic_weighted") {
    const semScores = rows.map((r, i) => messageSemanticWeight(r.content, currentQuery, i, nRows));
    const candIdx = rows
      .map((_, i) => i)
      .filter((i) => !latestIndices.has(i) && !pinnedSet.has(rows[i].id));
    const olderQuota = nTurns > 1 ? Math.max(1, (nTurns - 1) * 2) : 1;
    candIdx.sort((a, b) => (semScores[b] !== semScores[a] ? semScores[b] - semScores[a] : b - a));
    const chosen = new Set(candIdx.slice(0, olderQuota));
    for (let i = 0; i < nRows; i += 1) {
      if (latestIndices.has(i)) {
        included[i] = true;
        weights[i] = 1.0;
        reasons[i] = "Güncel tur";
      } else if (pinnedSet.has(rows[i].id)) {
        included[i] = true;
        weights[i] = 1.0;
        reasons[i] = "Sabitli (Çıpa)";
      } else if (chosen.has(i)) {
        included[i] = true;
        weights[i] = semScores[i];
        reasons[i] = "Yüksek anlamsal ağırlık";
      } else {
        included[i] = false;
        weights[i] = semScores[i];
        reasons[i] = "Düşük anlamsal ağırlık";
      }
    }
  } else {
    const rawTurns = Math.max(1, Math.min(2, nTurns));
    const rawCutoff = totalTurns >= 2 ? Math.max(2, totalTurns - rawTurns + 1) : 1;
    const foldableTurns: number[] = [];
    const turnToIndices = new Map<number, number[]>();

    for (let i = 0; i < nRows; i += 1) {
      const tIdx = turnIndices[i];
      if (latestIndices.has(i)) {
        included[i] = true;
        weights[i] = 1.0;
        reasons[i] = "Güncel tur";
      } else if (pinnedSet.has(rows[i].id) && lockPinned) {
        included[i] = true;
        weights[i] = 1.0;
        reasons[i] = "Sabitli (Çıpa)";
      } else if (tIdx >= rawCutoff) {
        included[i] = true;
        weights[i] = 0.85;
        reasons[i] = "Yakın ham tur";
      } else {
        included[i] = true;
        compressed[i] = true;
        weights[i] = Number((0.45 + 0.15 * (tIdx / Math.max(1, totalTurns))).toFixed(2));
        if (!turnToIndices.has(tIdx)) {
          turnToIndices.set(tIdx, []);
          foldableTurns.push(tIdx);
        }
        turnToIndices.get(tIdx)!.push(i);
      }
    }

    const foldLevel: CompressionLevel = effectiveComp !== "none" ? effectiveComp : "extractive";
    for (let pos = 0; pos < foldableTurns.length; pos += 2) {
      const groupTurns = foldableTurns.slice(pos, pos + 2);
      const tStart = groupTurns[0];
      const tEnd = groupTurns[groupTurns.length - 1];
      const spanLabel = tEnd > tStart ? `T${tStart}-T${tEnd}` : `T${tStart}`;
      const groupIndices = groupTurns.flatMap((t) => turnToIndices.get(t) ?? []);
      const combinedParts: string[] = [];
      const nodeIds: string[] = [];
      for (const idx of groupIndices) {
        reasons[idx] = `Özet düğümü (${spanLabel})`;
        nodeIds.push(rows[idx].id);
        const { text: cText } = compressText(rows[idx].content, foldLevel, lockFormulas, lockCode);
        const cClean = cText.replace(/^\[(Anahtar|Sentez)\]\s*/, "");
        combinedParts.push(`${rows[idx].role || "user"}: ${cClean}`);
      }
      const nodeText = `[Özet Düğümü ${spanLabel}] ${combinedParts.join(" | ")}`;
      foldedNodeEntries.push({
        role: "summary",
        content: nodeText,
        id: nodeIds[nodeIds.length - 1],
        source_ids: nodeIds,
      });
      previewSummaryLines.push(nodeText);
    }
  }

  const foldedIndexSet = new Set<number>();
  if (cleanStrategy === "hierarchical_tree") {
    for (let i = 0; i < nRows; i += 1) {
      if (compressed[i]) foldedIndexSet.add(i);
    }
  }
  olderEntries.push(...foldedNodeEntries);

  for (let i = 0; i < nRows; i += 1) {
    if (latestIndices.has(i) || !included[i] || foldedIndexSet.has(i)) continue;
    let content = rows[i].content;
    const isPinnedExempt = pinnedSet.has(rows[i].id) && lockPinned;
    if (effectiveComp !== "none" && !isPinnedExempt) {
      const res = compressText(content, effectiveComp, lockFormulas, lockCode);
      if (res.compressed) {
        compressed[i] = true;
        const tag = effectiveComp === "extractive" ? "Anahtar çıkarım" : "Sentez";
        reasons[i] = `${reasons[i]} (${tag})`;
        previewSummaryLines.push(`[T${turnIndices[i]} · ${rows[i].role || "user"}] ${previewLine(res.text, 160)}`);
        content = res.text;
      }
    }
    olderEntries.push({ role: rows[i].role, content, id: rows[i].id });
  }

  const includedTexts = olderEntries.map((e) => e.content);
  for (const idx of [...latestIndices].sort((a, b) => a - b)) {
    includedTexts.push(rows[idx].content);
  }
  const fidelity = evaluateFidelity(rows, includedTexts, injectedList);

  const auditRows: ContextAuditRow[] = rows.map((row, i) => ({
    message_id: row.id,
    turn_index: turnIndices[i],
    role: row.role,
    preview: previewLine(row.content, 120),
    tokens: msgTokens[i],
    pinned: pinnedSet.has(row.id),
    included: included[i],
    compressed: compressed[i],
    weight: weights[i],
    reason: reasons[i],
  }));

  return {
    strategy: cleanStrategy,
    sliding_window_turns: nTurns,
    compression_level: cleanComp,
    effective_compression: effectiveComp,
    compression_triggered: compressionTriggered,
    fill_pct: fillPct,
    compression_threshold_pct: thresholdPct,
    locks: { formulas: lockFormulas, code: lockCode, pinned: lockPinned },
    pinned_message_ids: pinnedList,
    injected_terms: injectedList,
    audit_rows: auditRows,
    fidelity,
    budget,
    preview_summary_lines: previewSummaryLines,
    older_entries: olderEntries,
    any_excluded_or_compressed: included.some((inc, idx) => !inc || compressed[idx]),
  };
}

export function analyzeContext(
  rows: SimpleRow[],
  model: ModelAdapter | null,
  cfg: RuntimeConfigData,
  opts: {
    conversationId?: string;
    intent?: string | null;
    pinnedMessageIds?: string[];
    injectedTerms?: string[];
  } = {},
): ContextAnalysisResponse {
  const tokenize = resolveTokenizer(model);
  const plan = planContext(rows, tokenize, cfg, opts);
  return {
    schema_version: SCHEMA_VERSION,
    conversation_id: opts.conversationId ?? "",
    strategy: plan.strategy,
    sliding_window_turns: plan.sliding_window_turns,
    compression_level: plan.compression_level,
    compression_triggered: plan.compression_triggered,
    fill_pct: plan.fill_pct,
    compression_threshold_pct: plan.compression_threshold_pct,
    locks: plan.locks,
    pinned_message_ids: plan.pinned_message_ids,
    injected_terms: plan.injected_terms,
    audit_rows: plan.audit_rows,
    fidelity: plan.fidelity,
    budget: plan.budget,
    preview_summary_lines: plan.preview_summary_lines,
  };
}

export function buildContext(
  rows: SimpleRow[],
  model: ModelAdapter,
  cfg: RuntimeConfigData,
  behavior: Record<string, Record<string, number>> = {},
  opts: {
    intent?: string | null;
    pinnedMessageIds?: string[];
  } = {},
): ContextSnapshot {
  if (
    rows.length < 2 ||
    rows[rows.length - 2].role !== "user" ||
    rows[rows.length - 1].role !== "assistant"
  ) {
    throw new PipelineError("CONTEXT_TURN_REQUIRED");
  }

  const tokenize: TokenizeFn = (t, s) => model.tokenize(t, s);
  const plan = planContext(rows, tokenize, cfg, opts);

  const cap = Math.min(Math.floor(cfg.MAX_CONTEXT_TOKENS / 2), 1200);
  const query = rows[rows.length - 2].content;
  const answer = rows[rows.length - 1].content;
  const currentLimit = Math.floor(cap / 3);
  let current = clipTokens(query, tokenize, currentLimit);
  let reply = clipTokens(answer, tokenize, Math.floor(cap / 3));

  const pinnedSet = new Set(plan.pinned_message_ids);
  const lockPinned = Boolean(cfg.lock_pinned ?? true);
  const anchorId = plan.strategy === "anchor_recent" && rows.length > 0 ? rows[0].id : null;

  const older: OlderEntry[] = [];
  let historyBudget = Math.max(
    Math.floor(cap / 4),
    cap - countTokens(current, tokenize) - countTokens(reply, tokenize) - 64,
  );
  historyBudget = Math.min(historyBudget, Math.floor(cap / 2));

  for (const item of plan.older_entries) {
    const itemCap = pinnedSet.has(item.id) || item.role === "summary" ? 160 : 100;
    const entry: OlderEntry = {
      role: item.role,
      content: clipTokens(item.content, tokenize, itemCap),
      id: item.id,
      ...(item.source_ids ? { source_ids: [...item.source_ids] } : {}),
    };
    while (older.length > 0 && tokenize(canonicalJson([...older, entry]), false).length > historyBudget) {
      const evictIdx = older.findIndex((e) => !(lockPinned && pinnedSet.has(e.id)) && e.id !== anchorId);
      if (evictIdx < 0) break;
      older.splice(evictIdx, 1);
    }
    if (tokenize(canonicalJson([...older, entry]), false).length <= historyBudget) {
      older.push(entry);
    }
  }

  let stats: Record<string, Record<string, number>> = behavior ?? {};

  const pack = (): string => {
    const packedHistory = older.map((e) => ({ role: e.role, content: e.content, id: e.id }));
    return canonicalJson({
      current_query: current,
      answer: reply,
      history: packedHistory,
      behavior_summary: stats,
    });
  };

  let summary = pack();
  while (tokenize(summary, false).length > cap && older.length > 0) {
    const evictIdx = older.findIndex((e) => !(lockPinned && pinnedSet.has(e.id)));
    older.splice(evictIdx >= 0 ? evictIdx : 0, 1);
    summary = pack();
  }
  if (tokenize(summary, false).length > cap && Object.keys(stats).length > 0) {
    stats = {};
    summary = pack();
  }
  while (tokenize(summary, false).length > cap && reply.length > 0) {
    reply = reply.slice(0, Math.floor(reply.length / 2));
    summary = pack();
  }
  while (tokenize(summary, false).length > cap && current.length > 16) {
    current = current.slice(0, Math.floor(current.length / 2));
    summary = pack();
  }
  if (tokenize(summary, false).length > cap) {
    throw new PipelineError("CONTEXT_BUDGET_EXCEEDED");
  }

  const idList: string[] = [];
  for (const entry of older) {
    for (const sid of entry.source_ids ?? [entry.id]) {
      if (!idList.includes(sid)) idList.push(sid);
    }
  }
  idList.push(rows[rows.length - 2].id, rows[rows.length - 1].id);
  const cleanOlder = older.map((e) => ({ role: e.role, content: e.content, id: e.id }));
  const truncated =
    current !== query || reply !== answer || idList.length !== rows.length || plan.any_excluded_or_compressed;

  return {
    source_message_ids: idList,
    current_query: current,
    answer: reply,
    history: cleanOlder,
    summary,
    token_count: tokenize(summary, false).length,
    truncated,
    input_hash: digest(canonicalJson({ ids: idList, summary })),
    schema_version: SCHEMA_VERSION,
  };
}
