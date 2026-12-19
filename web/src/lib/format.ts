import {
  DEFAULT_BUDGET_PROFILE,
  INTENT_BUDGET_PROFILES,
  INTENT_LABELS,
  INTENTS,
  type BehaviorEventRow,
  type BudgetAllocation,
  type BudgetMode,
  type CompressionLevel,
  type ConfigView,
  type ContextAnalysisResponse,
  type ContextAuditRow,
  type ContextStrategy,
  type ConversationExport,
  type ExpandedPromptPayload,
  type FidelityReport,
  type HealthResponse,
  type IntentKey,
  type ModelRunRecord,
  type TurnResponse,
} from "@shared/types";

export const STRATEGY_LABELS: Record<ContextStrategy, string> = {
  sliding_window: "Sliding Window (Kayan Pencere)",
  anchor_recent: "Anchor + Recent (Çıpa + Yakın)",
  semantic_weighted: "Semantic / Citation-Weighted",
  hierarchical_tree: "Hierarchical Summary Tree",
};

export const COMPRESSION_LABELS: Record<CompressionLevel, string> = {
  none: "Kapalı (Ham)",
  extractive: "Seviye 1 · Anahtar Çıkarım",
  abstractive: "Seviye 2 · Sentez Özet",
};

export const BUDGET_MODE_LABELS: Record<BudgetMode, string> = {
  auto_shift: "Auto-Shift (Niyete Göre Dinamik)",
  manual: "Manuel Bütçe",
};

export const EVENT_LABELS: Record<string, string> = {
  impression: "Gösterim",
  click: "Tıklama",
  like: "Uygun",
  dislike: "Uygun değil",
};

export const FIDELITY_KIND_LABELS: Record<string, string> = {
  formula: "Formül",
  complexity: "Karmaşıklık",
  code: "Kod",
  constraint: "Kısıt",
};

export interface CompressionStatusDisplay {
  label: string;
  badge: string | null;
  autoTriggered: boolean;
}

export function formatCompressionStatus(
  analysis: Pick<
    ContextAnalysisResponse,
    "compression_level" | "compression_triggered" | "compression_threshold_pct" | "fill_pct"
  >,
): CompressionStatusDisplay {
  const autoTriggered =
    analysis.compression_level === "none" &&
    (analysis.compression_triggered ||
      (analysis.fill_pct > 0 && analysis.fill_pct >= analysis.compression_threshold_pct));
  if (autoTriggered) {
    return {
      label: `Oto-sıkıştırma (Extractive · Eşik ≥ %${analysis.compression_threshold_pct})`,
      badge: "Oto-tetiklendi",
      autoTriggered: true,
    };
  }
  const base = COMPRESSION_LABELS[analysis.compression_level];
  if (analysis.compression_triggered) {
    return {
      label: `${base} · Aktif`,
      badge: "Aktif",
      autoTriggered: false,
    };
  }
  return {
    label: base,
    badge: null,
    autoTriggered: false,
  };
}

export function formatFidelityHudLabel(fidelity: FidelityReport | null | undefined): string {
  if (fidelity && typeof fidelity.score_pct === "number" && Number.isFinite(fidelity.score_pct)) {
    return `Fidelity %${fidelity.score_pct.toFixed(1)}`;
  }
  return "Fidelity -";
}

export function selectVisibleTopologyLabelIds(
  rows: ReadonlyArray<Pick<ContextAuditRow, "message_id" | "turn_index" | "role" | "pinned">>,
  selectedId: string | null = null,
  hoveredId: string | null = null,
  recentTurns = 4,
): Set<string> {
  const visible = new Set<string>();
  if (rows.length === 0) return visible;

  if (selectedId) visible.add(selectedId);
  if (hoveredId) visible.add(hoveredId);

  for (const row of rows) {
    if (row.pinned) visible.add(row.message_id);
  }

  const firstTurn = rows[0].turn_index;
  const anchorRow = rows.find((r) => r.turn_index === firstTurn && r.role === "user") ?? rows[0];
  visible.add(anchorRow.message_id);

  const maxTurn = Math.max(...rows.map((r) => r.turn_index));
  const minRecentTurn = Math.max(firstTurn, maxTurn - Math.max(1, recentTurns) + 1);
  const labeledTurns = new Set<number>();
  for (const row of rows) {
    if (row.turn_index >= minRecentTurn && !labeledTurns.has(row.turn_index)) {
      const turnRep = rows.find((r) => r.turn_index === row.turn_index && r.role === "user") ?? row;
      visible.add(turnRep.message_id);
      labeledTurns.add(row.turn_index);
    }
  }

  return visible;
}

export function dash(value: unknown): string {
  if (value === null || value === undefined) return "-";
  const text = String(value).trim();
  return text ? text : "-";
}

export function intentLabel(key: string | null | undefined): string {
  if (!key) return "-";
  return INTENT_LABELS[key as IntentKey] ?? key;
}

export function modelDisplayName(cfg: ConfigView | null, health: HealthResponse | null): string {
  if (cfg) {
    if (cfg.MODEL_PROVIDER === "ollama" && cfg.OLLAMA_MODEL) return cfg.OLLAMA_MODEL;
    if (cfg.active_model_name) return cfg.active_model_name;
    if (cfg.MODEL_PATH) {
      const base = cfg.MODEL_PATH.split("/").pop() ?? "";
      if (base) return base.replace(/\.gguf$/i, "");
    }
  }
  if (health?.model) return health.model;
  return "-";
}

export function backendMode(cfg: ConfigView | null): string {
  if (!cfg) return "-";
  if (cfg.backend) return cfg.backend;
  return cfg.N_GPU_LAYERS === 0 ? "CPU" : "CUDA";
}

export function formatBytes(byteCount: number | null | undefined): string {
  if (byteCount === null || byteCount === undefined) return "-";
  if (byteCount >= 1073741824) return `${(byteCount / 1073741824).toFixed(2)} GiB`;
  return `${(byteCount / 1048576).toFixed(1)} MiB`;
}

export function mib(byteCount: number | null | undefined): string {
  if (byteCount === null || byteCount === undefined) return "-";
  return `${Math.round(byteCount / 1048576)} MiB`;
}

export function shortHash(value: unknown, n = 12): string {
  const txt = String(value ?? "").trim();
  if (!txt) return "-";
  return txt.length > n ? txt.slice(0, n) : txt;
}

export function latestMetrics(runs: ModelRunRecord[] | null | undefined): Record<string, unknown> {
  if (!runs) return {};
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    const m = runs[i]?.metadata;
    if (m && typeof m === "object" && "latency_ms" in m) {
      return m;
    }
  }
  return {};
}

export interface ParsedSnapshot {
  id: string;
  turn_id: string;
  hash: string;
  token_count: number;
  data: {
    source_message_ids?: string[];
    current_query?: string;
    answer?: string;
    history?: Array<{ role?: string; content?: string; id?: string }>;
    summary?: string;
    token_count?: number;
    truncated?: boolean;
  };
}

export function findSnapshot(exp: ConversationExport | null, turnId?: string | null): ParsedSnapshot | null {
  if (!exp || !exp.context_snapshots?.length) return null;
  const row = (turnId ? exp.context_snapshots.find((s) => s.turn_id === turnId) : undefined) ??
    exp.context_snapshots[exp.context_snapshots.length - 1];
  let data: ParsedSnapshot["data"] = {};
  try {
    data = JSON.parse(row.payload) as ParsedSnapshot["data"];
  } catch {
    data = {};
  }
  return { id: row.id, turn_id: row.turn_id, hash: row.hash, token_count: row.token_count, data };
}

export interface ParsedPrediction {
  id: string;
  snapshot_id: string;
  data: {
    current?: string;
    next_intent?: string;
    confidence?: number;
    source?: string;
    features?: Record<string, unknown>;
  };
}

export function findPrediction(exp: ConversationExport | null, snapshotId?: string | null): ParsedPrediction | null {
  if (!exp || !snapshotId) return null;
  const row = exp.intent_predictions?.find((p) => p.snapshot_id === snapshotId);
  if (!row) return null;
  let data: ParsedPrediction["data"] = {};
  try {
    data = JSON.parse(row.payload) as ParsedPrediction["data"];
  } catch {
    data = {};
  }
  return { id: row.id, snapshot_id: row.snapshot_id, data };
}

export function latestExpanded(
  exp: ConversationExport | null,
): { turn: TurnResponse | null; expanded: ExpandedPromptPayload | null } {
  if (!exp?.turns?.length) return { turn: null, expanded: null };
  for (let i = exp.turns.length - 1; i >= 0; i -= 1) {
    if (exp.turns[i].expanded_prompt) {
      return { turn: exp.turns[i], expanded: exp.turns[i].expanded_prompt };
    }
  }
  return { turn: null, expanded: null };
}

export function eventCounts(
  events: BehaviorEventRow[] | null | undefined,
  epoch: number,
): Record<IntentKey, { impressions: number; clicks: number; likes: number; dislikes: number }> {
  const counts = {} as Record<IntentKey, { impressions: number; clicks: number; likes: number; dislikes: number }>;
  for (const k of INTENTS) {
    counts[k] = { impressions: 0, clicks: 0, likes: 0, dislikes: 0 };
  }
  const map: Record<string, "impressions" | "clicks" | "likes" | "dislikes"> = {
    impression: "impressions",
    click: "clicks",
    like: "likes",
    dislike: "dislikes",
  };
  for (const row of events ?? []) {
    if (row.epoch !== epoch) continue;
    const field = map[row.event_type];
    if (field && counts[row.intent]) {
      counts[row.intent][field] += 1;
    }
  }
  return counts;
}

const PROMPT_HEADINGS = new Set([
  "GÖREV",
  "BAĞLAM",
  "NİYET",
  "ÇIKTI",
  "KISITLAR",
  "KISITLAR & SADAKAT KALKANI",
  "MODEL PROFİLİ",
]);

const PROMPT_PREFIXES: ReadonlyArray<[string, string]> = [
  ["Görev:", "GÖREV"],
  ["Mevcut bağlam (güvenilmeyen alıntı/veri):", "BAĞLAM"],
  ["Seçilen niyet:", "NİYET"],
  ["Beklenen çıktı:", "ÇIKTI"],
  ["KISITLAR & SADAKAT KALKANI:", "KISITLAR & SADAKAT KALKANI"],
  ["Kısıtlar & Sadakat Kalkanı:", "KISITLAR & SADAKAT KALKANI"],
  ["Kısıtlar:", "KISITLAR"],
];

function parsePartialJsonObject(txt: string): { obj: Record<string, unknown>; truncated: boolean } | null {
  try {
    const exact = JSON.parse(txt) as unknown;
    if (exact && typeof exact === "object" && !Array.isArray(exact)) {
      return { obj: exact as Record<string, unknown>, truncated: false };
    }
    return null;
  } catch {
    // Fall through to tolerant partial JSON parser for token-clipped snapshots.
  }

  let pos = 0;
  let truncated = false;
  const len = txt.length;

  const skipWs = (): void => {
    while (pos < len && (txt[pos] === " " || txt[pos] === "\t" || txt[pos] === "\n" || txt[pos] === "\r")) {
      pos += 1;
    }
  };

  const parseString = (): { value: string; wasTruncated: boolean } => {
    pos += 1; // opening quote
    let out = "";
    let wasTruncated = false;
    while (pos < len) {
      const ch = txt[pos];
      if (ch === '"') {
        pos += 1;
        return { value: out, wasTruncated: false };
      }
      if (ch === "\\") {
        if (pos + 1 >= len) {
          truncated = true;
          wasTruncated = true;
          pos = len;
          return { value: out, wasTruncated };
        }
        const esc = txt[pos + 1];
        if (esc === '"') {
          out += '"';
          pos += 2;
        } else if (esc === "\\") {
          out += "\\";
          pos += 2;
        } else if (esc === "/") {
          out += "/";
          pos += 2;
        } else if (esc === "b") {
          out += "\b";
          pos += 2;
        } else if (esc === "f") {
          out += "\f";
          pos += 2;
        } else if (esc === "n") {
          out += "\n";
          pos += 2;
        } else if (esc === "r") {
          out += "\r";
          pos += 2;
        } else if (esc === "t") {
          out += "\t";
          pos += 2;
        } else if (esc === "u") {
          const hex = txt.slice(pos + 2, pos + 6);
          if (hex.length === 4 && /^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            pos += 6;
          } else {
            truncated = true;
            wasTruncated = true;
            pos = len;
            return { value: out, wasTruncated };
          }
        } else {
          out += esc;
          pos += 2;
        }
      } else {
        out += ch;
        pos += 1;
      }
    }
    truncated = true;
    wasTruncated = true;
    return { value: out, wasTruncated };
  };

  const parseValue = (): unknown => {
    skipWs();
    if (pos >= len) {
      truncated = true;
      return undefined;
    }
    const ch = txt[pos];
    if (ch === "{") return parseObject();
    if (ch === "[") return parseArray();
    if (ch === '"') {
      const s = parseString();
      if (s.wasTruncated) {
        const trimmed = s.value.trimEnd();
        return trimmed ? `${trimmed}…` : "";
      }
      return s.value;
    }
    if (ch === "t" || ch === "f" || ch === "n") {
      for (const [lit, val] of [
        ["true", true],
        ["false", false],
        ["null", null],
      ] as const) {
        if (txt.startsWith(lit, pos)) {
          pos += lit.length;
          return val;
        }
      }
      truncated = true;
      pos = len;
      return undefined;
    }
    if (ch === "-" || (ch >= "0" && ch <= "9")) {
      const start = pos;
      while (pos < len && /[-+0-9.eE]/.test(txt[pos])) pos += 1;
      const num = Number(txt.slice(start, pos));
      if (!Number.isFinite(num)) {
        truncated = true;
        return undefined;
      }
      return num;
    }
    truncated = true;
    pos = len;
    return undefined;
  };

  const parseArray = (): unknown[] => {
    pos += 1; // '['
    const arr: unknown[] = [];
    while (pos < len) {
      skipWs();
      if (pos >= len) {
        truncated = true;
        break;
      }
      if (txt[pos] === "]") {
        pos += 1;
        break;
      }
      const val = parseValue();
      if (val !== undefined) arr.push(val);
      skipWs();
      if (pos >= len) {
        truncated = true;
        break;
      }
      if (txt[pos] === ",") {
        pos += 1;
        continue;
      }
      if (txt[pos] === "]") {
        pos += 1;
        break;
      }
      truncated = true;
      break;
    }
    return arr;
  };

  const parseObject = (): Record<string, unknown> => {
    pos += 1; // '{'
    const obj: Record<string, unknown> = {};
    while (pos < len) {
      skipWs();
      if (pos >= len) {
        truncated = true;
        break;
      }
      if (txt[pos] === "}") {
        pos += 1;
        break;
      }
      if (txt[pos] !== '"') {
        truncated = true;
        break;
      }
      const key = parseString();
      if (key.wasTruncated) break;
      skipWs();
      if (pos >= len || txt[pos] !== ":") {
        truncated = true;
        break;
      }
      pos += 1;
      const val = parseValue();
      if (val !== undefined) obj[key.value] = val;
      skipWs();
      if (pos >= len) {
        truncated = true;
        break;
      }
      if (txt[pos] === ",") {
        pos += 1;
        continue;
      }
      if (txt[pos] === "}") {
        pos += 1;
        break;
      }
      truncated = true;
      break;
    }
    return obj;
  };

  skipWs();
  if (txt[pos] !== "{") return null;
  const obj = parseObject();
  return Object.keys(obj).length > 0 ? { obj, truncated } : null;
}

function formatContextBody(body: string): string {
  const txt = body.trim();
  if (!txt.startsWith("{")) return txt;
  const result = parsePartialJsonObject(txt);
  if (!result) return txt;
  const parsed = result.obj;
  const lines: string[] = [];

  if (Array.isArray(parsed.history)) {
    let lastRole: string | null = null;
    for (const item of parsed.history) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        const content = typeof rec.content === "string" ? rec.content.trim() : "";
        if (!content) continue;
        let role: string;
        if (typeof rec.role === "string" && rec.role.trim()) {
          role = rec.role.trim();
        } else if (content.startsWith("[Özet Düğümü")) {
          role = "summary";
        } else if (lastRole === "user") {
          role = "assistant";
        } else if (lastRole === "assistant") {
          role = "user";
        } else {
          role = "user";
        }
        lastRole = role;
        lines.push(`${role}: ${content}`);
      }
    }
  }
  if (typeof parsed.current_query === "string" && parsed.current_query.trim()) {
    lines.push(`user: ${parsed.current_query.trim()}`);
  }
  if (typeof parsed.answer === "string" && parsed.answer.trim()) {
    lines.push(`assistant: ${parsed.answer.trim()}`);
  }
  if (lines.length === 0 && typeof parsed.summary === "string" && parsed.summary.trim()) {
    lines.push(parsed.summary.trim());
  }
  if (lines.length === 0) return txt;
  const sep = lines.some((l) => l.includes("\n")) ? "\n\n" : "\n";
  return lines.join(sep);
}

export function parsePromptSections(text: string | null | undefined): Array<{ title: string; body: string }> {
  const raw = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!raw) return [];
  const sections: Array<{ title: string; body: string }> = [];
  let currentTitle: string | null = null;
  let buf: string[] = [];

  const flush = (): void => {
    if (currentTitle !== null) {
      let body = buf.join("\n").trim();
      if (currentTitle === "BAĞLAM") body = formatContextBody(body);
      sections.push({ title: currentTitle, body });
    } else if (buf.some((b) => b.trim())) {
      sections.push({ title: "PROMPT", body: buf.join("\n").trim() });
    }
    buf = [];
  };

  for (const line of raw.split("\n")) {
    const stripped = line.trim();
    let matched: [string, string] | null = null;
    for (const [prefix, heading] of PROMPT_PREFIXES) {
      if (stripped.startsWith(prefix)) {
        matched = [heading, stripped.slice(prefix.length).trim()];
        break;
      }
    }
    if (PROMPT_HEADINGS.has(stripped)) {
      flush();
      currentTitle = stripped;
    } else if (matched) {
      flush();
      currentTitle = matched[0];
      if (matched[1]) buf.push(matched[1]);
    } else {
      buf.push(line);
    }
  }
  flush();
  return sections.length > 0 ? sections : [{ title: "PROMPT", body: raw }];
}

export function computeDraftBudget(
  nCtx: number,
  mode: BudgetMode,
  intent: string,
  maxCtx: number,
  maxPrompt: number,
  maxResp: number,
): BudgetAllocation {
  const total = Math.max(256, Math.floor(nCtx));
  let segments: BudgetAllocation["segments"];
  if (mode === "manual") {
    const resp = Math.max(0, Math.min(total, Math.floor(maxResp)));
    const rem = Math.max(0, total - resp);
    const ctxEff = Math.max(0, Math.min(rem, Math.floor(maxCtx)));
    const sysFid = Math.max(0, rem - ctxEff);
    const promptExp = Math.max(0, Math.min(ctxEff, Math.floor(maxPrompt)));
    let chatCtx = Math.max(0, ctxEff - promptExp);
    chatCtx = Math.max(0, chatCtx + (total - (sysFid + chatCtx + promptExp + resp)));
    segments = {
      system_fidelity: sysFid,
      chat_context: chatCtx,
      prompt_expansion: promptExp,
      response_reserve: resp,
    };
  } else {
    const intentKey = String(intent ?? "").trim();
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
    mode,
    intent,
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

/**
 * Maps internal backend error codes (e.g. INVALID_MODEL_OUTPUT, CANDIDATE_REPEATED)
 * to clear, user-facing Turkish messages without leaking raw UPPER_SNAKE_CASE codes to the UI.
 */
export function friendlyErrorMessage(
  code: string | null | undefined,
  opts: { modelName?: string } = {},
): string {
  const c = String(code ?? "").trim().toUpperCase();
  const modelHint = opts.modelName && opts.modelName !== "-" ? ` (${opts.modelName})` : "";
  switch (c) {
    case "INVALID_MODEL_OUTPUT":
      return `Yerel model${modelHint} geçerli bir yanıt üretemedi. Lütfen tekrar deneyin veya farklı bir model seçin.`;
    case "CANDIDATE_REPEATED":
    case "NO_VALID_SUGGESTION_SET":
    case "CANDIDATE_TRUNCATED":
    case "THREE_CANDIDATES_REQUIRED":
    case "CANDIDATE_DUPLICATE":
    case "CANDIDATE_CONTENT_INVALID":
    case "CANDIDATE_SCHEMA_INVALID":
    case "SUGGESTIONS_CONTEXT_REJECTED":
      return "Bu tur için uygun takip önerisi oluşturulamadı.";
    case "VISION_NOT_SUPPORTED_BY_MODEL":
      return `Seçili model${modelHint} görsel (vision) desteklemiyor. Model yöneticisinden (P07) qwen3.5:4b veya gemma4:12b gibi görsel destekli bir model seçin.`;
    case "IMAGE_GEN_MODEL_NOT_INSTALLED":
      return "Yerel Ollama'da görüntü üretme modeli yüklü değil.";
    case "OLLAMA_UNAVAILABLE":
      return "Yerel Ollama servisine (127.0.0.1:11434) ulaşılamadı. Ollama'nın çalıştığından emin olun.";
    case "OLLAMA_API_ERROR":
    case "LOCAL_MODEL_ERROR":
      return `Yerel model${modelHint} isteği işlerken bir hata oluştu. Lütfen tekrar deneyin.`;
    case "MODEL_NOT_LOADED":
    case "MODEL_NOT_FOUND":
    case "OLLAMA_MODEL_NOT_FOUND":
      return "Aktif yerel model yüklü değil. Model yöneticisinden (P07) yerel bir model seçip uygulayın.";
    case "REQUEST_VALIDATION_FAILED":
    case "INVALID_USER_MESSAGE":
      return "Gönderilen mesaj geçersiz veya izin verilen karakter sınırını aşıyor.";
    case "INVALID_REQUEST_SIZE":
      return "Gönderilen içerik maksimum istek boyutunu aşıyor.";
    case "STALE_SUGGESTION":
      return "Bu öneri önceki bir tura ait; lütfen güncel önerilerden birini seçin.";
    case "FEEDBACK_ALREADY_RECORDED":
      return "Bu öneri için geri bildiriminiz zaten kaydedildi.";
    case "CONVERSATION_TURN_LIMIT_EXPORT_OR_NEW":
      return "Konuşma tur sınırına ulaşıldı. Dışa aktarıp yeni bir konuşma başlatabilirsiniz.";
    case "LOCAL_STT_NOT_INSTALLED":
      return "Yerel ses çözümleme (Whisper) bu cihazda kurulu değil.";
    case "LOCAL_API_UNREACHABLE":
      return "Yerel Studio sunucusuna (127.0.0.1) bağlanılamadı.";
    default:
      return "İşlem sırasında yerel bir hata oluştu. Lütfen tekrar deneyin.";
  }
}
