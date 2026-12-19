/**
 * Bounded, 100% local, read-only & deterministic tools for Ollama function calling (ADR 0008).
 * Zero external network access, zero filesystem mutation, zero shell execution.
 */
import type { ContextAnalysisResponse, RuntimeStats } from "../../../shared/types.js";
import type { OllamaToolDef } from "../llm/types.js";

const TOOL_INTENT_RE =
  /\b(bağlam|baglam|fidelity|sadakat|doluluk|topoloji|sıkıştırma|sikistirma|bütçe|butce|metrik|p95|gecikme|latency|token\/sn|tok\/s|aktif model|çalışma zamanı|calisma zamani|runtime|engellenen|önceki mesaj|onceki mesaj|geçmiş|gecmis|daha önce|daha once|ne konuştuk|ne konustuk|history|previous message|earlier|hesapla|calculate|evaluate|sqrt|log10|log2|pow|araç|arac|tool)\b|\d+\s*[+\-*/^%]\s*\d+/i;

/**
 * Lazy / intent-gated local tool routing: only attach the 4 tool JSON schemas
 * when the user query plausibly requires context inspection, runtime metrics,
 * conversation history search, or deterministic math evaluation.
 */
export function shouldAttachLocalTools(query: string): boolean {
  const clean = String(query ?? "").trim();
  if (!clean) return false;
  return TOOL_INTENT_RE.test(clean);
}

export const LOCAL_TOOLS: OllamaToolDef[] = [
  {
    type: "function",
    function: {
      name: "get_conversation_context",
      description:
        "Aktif konuşmanın bağlam stratejisi, doluluk yüzdesi, sıkıştırma durumu ve Context Fidelity Guard skorunu döndürür.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_runtime_metrics",
      description:
        "Yerel model çalışma zamanı metriklerini (aktif model, p95 gecikme, ortalama token/sn, bellek ve engellenen dış ağ denemesi) döndürür.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_conversation_history",
      description: "Mevcut konuşma geçmişinde anahtar kelimeye göre önceki mesajları arar.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Aranacak anahtar kelime veya ifade" },
          limit: { type: "number", description: "En fazla döndürülecek eşleşme sayısı (1-5 arası)" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "evaluate_expression",
      description:
        "Matematiksel bir ifadeyi (+, -, *, /, ^, %, parantez, sqrt, log, abs, min, max, round, pow, pi, e) güvenli ve deterministik biçimde hesaplar.",
      parameters: {
        type: "object",
        properties: {
          expression: { type: "string", description: "Hesaplanacak ifade, örn: (1024 * 3) / 4 + sqrt(16)" },
        },
        required: ["expression"],
      },
    },
  },
];

// --- Safe recursive-descent math evaluator (no eval / Function) ---

type MathToken =
  | { kind: "num"; value: number }
  | { kind: "id"; value: string }
  | { kind: "op"; value: string };

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const MATH_FUNCS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => Math.sqrt(x),
  log: (x) => Math.log(x),
  log10: (x) => Math.log10(x),
  log2: (x) => Math.log2(x),
  abs: (x) => Math.abs(x),
  round: (x) => Math.round(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  min: (...xs) => Math.min(...xs),
  max: (...xs) => Math.max(...xs),
  pow: (a, b) => Math.pow(a, b),
};

function tokenizeMath(expr: string): MathToken[] {
  const tokens: MathToken[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j += 1;
      const num = Number(expr.slice(i, j));
      if (!Number.isFinite(num)) throw new Error("INVALID_NUMBER");
      tokens.push({ kind: "num", value: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j += 1;
      tokens.push({ kind: "id", value: expr.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if (expr.slice(i, i + 2) === "**") {
      tokens.push({ kind: "op", value: "**" });
      i += 2;
      continue;
    }
    if ("+-*/%^(),".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    throw new Error(`UNEXPECTED_CHAR:${ch}`);
  }
  return tokens;
}

export function safeEvaluateMath(expression: string): { expression: string; result: number } {
  const clean = String(expression ?? "").trim();
  if (!clean || clean.length > 200) {
    throw new Error("INVALID_EXPRESSION");
  }
  const tokens = tokenizeMath(clean);
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number => {
    let left = parseTerm();
    while (peek()?.kind === "op" && (peek()?.value === "+" || peek()?.value === "-")) {
      const op = consume().value;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (peek()?.kind === "op" && (peek()?.value === "*" || peek()?.value === "/" || peek()?.value === "%")) {
      const op = consume().value;
      const right = parsePower();
      if (op === "*") left *= right;
      else if (op === "/") {
        if (right === 0) throw new Error("DIVISION_BY_ZERO");
        left /= right;
      } else {
        if (right === 0) throw new Error("DIVISION_BY_ZERO");
        left %= right;
      }
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (peek()?.kind === "op" && (peek()?.value === "^" || peek()?.value === "**")) {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek()?.kind === "op" && (peek()?.value === "+" || peek()?.value === "-")) {
      const op = consume().value;
      const v = parseUnary();
      return op === "-" ? -v : v;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) throw new Error("UNEXPECTED_END");
    if (tok.kind === "num") {
      consume();
      return tok.value;
    }
    if (tok.kind === "id") {
      consume();
      if (peek()?.kind === "op" && peek()?.value === "(") {
        const fn = MATH_FUNCS[tok.value];
        if (!fn) throw new Error(`UNKNOWN_FUNCTION:${tok.value}`);
        consume(); // (
        const args: number[] = [];
        if (!(peek()?.kind === "op" && peek()?.value === ")")) {
          args.push(parseExpr());
          while (peek()?.kind === "op" && peek()?.value === ",") {
            consume();
            args.push(parseExpr());
          }
        }
        if (peek()?.kind !== "op" || peek()?.value !== ")") throw new Error("MISSING_PAREN");
        consume();
        return fn(...args);
      }
      if (tok.value in MATH_CONSTANTS) {
        return MATH_CONSTANTS[tok.value];
      }
      throw new Error(`UNKNOWN_IDENTIFIER:${tok.value}`);
    }
    if (tok.kind === "op" && tok.value === "(") {
      consume();
      const val = parseExpr();
      if (peek()?.kind !== "op" || peek()?.value !== ")") throw new Error("MISSING_PAREN");
      consume();
      return val;
    }
    throw new Error("INVALID_SYNTAX");
  };

  const value = parseExpr();
  if (pos !== tokens.length || !Number.isFinite(value)) {
    throw new Error("INVALID_SYNTAX");
  }
  return { expression: clean, result: Number(value.toFixed(10)) };
}

export interface LocalToolContext {
  getContextAnalysis: () => ContextAnalysisResponse;
  getRuntimeStats: () => RuntimeStats;
  getHistoryRows: () => Array<{ id: string; role: string; content: string; created_at?: string }>;
}

export function executeLocalTool(
  name: string,
  args: Record<string, unknown>,
  ctx: LocalToolContext,
): unknown {
  switch (name) {
    case "get_conversation_context": {
      const a = ctx.getContextAnalysis();
      return {
        strategy: a.strategy,
        compression_level: a.compression_level,
        compression_triggered: a.compression_triggered,
        fill_pct: a.fill_pct,
        fidelity_score_pct: a.fidelity.score_pct,
        dropped_terms: a.fidelity.items.filter((i) => !i.in_context && !i.injected).map((i) => i.term),
        pinned_count: a.pinned_message_ids.length,
        budget: a.budget,
      };
    }
    case "get_runtime_metrics": {
      const r = ctx.getRuntimeStats();
      return {
        provider: r.provider,
        active_model_name: r.active_model_name,
        model_loaded: r.model_loaded,
        p95_latency_ms: r.p95_latency_ms,
        avg_tokens_per_second: r.avg_tokens_per_second,
        conversation_count: r.conversation_count,
        turn_count: r.turn_count,
        blocked_network_attempts: r.blocked_network_attempts,
      };
    }
    case "search_conversation_history": {
      const q = String(args.query ?? "").trim().toLowerCase();
      if (!q) return { matches: [] };
      const limit = Math.max(1, Math.min(5, Number(args.limit ?? 3) || 3));
      const rows = ctx.getHistoryRows();
      const matches = rows
        .map((r, idx) => ({ ...r, index: idx + 1 }))
        .filter((r) => r.content.toLowerCase().includes(q))
        .slice(-limit)
        .map((r) => ({
          message_index: r.index,
          role: r.role,
          excerpt: r.content.slice(0, 320),
          created_at: r.created_at ?? "",
        }));
      return { query: q, matches };
    }
    case "evaluate_expression": {
      try {
        return safeEvaluateMath(String(args.expression ?? ""));
      } catch (err) {
        return { error: err instanceof Error ? err.message : "EVAL_ERROR" };
      }
    }
    default:
      return { error: `UNKNOWN_TOOL:${name}` };
  }
}
