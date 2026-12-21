import React, { useEffect, useMemo, useState } from "react";
import * as Switch from "@radix-ui/react-switch";
import * as Tabs from "@radix-ui/react-tabs";
import {
  VALID_BUDGET_MODES,
  VALID_COMPRESSIONS,
  VALID_OUTPUT_FORMATS,
  VALID_STRATEGIES,
  VALID_SUGGESTION_STYLES,
  type BudgetMode,
  type CompressionLevel,
  type ContextStrategy,
  type OutputFormat,
  type SuggestionStyle,
} from "@shared/types";
import { Budget4LaneBar } from "../components/Budget4LaneBar";
import { RankingBar } from "../components/RankingBar";
import { useStudio, type FontScale, type SugViewMode, type ThemePref } from "../context/StudioContext";
import { api, LocalApiError } from "../lib/api";
import {
  BUDGET_MODE_LABELS,
  COMPRESSION_LABELS,
  computeDraftBudget,
  dash,
  STRATEGY_LABELS,
} from "../lib/format";

type SettingsTab = "inference" | "context" | "prompt" | "ranking" | "learning" | "appearance";

interface DraftState {
  TEMPERATURE: number;
  TOP_P: number;
  SEED: number;
  N_THREADS: number;
  backend: "CPU" | "CUDA";
  N_GPU_LAYERS: number;
  N_CTX: number;
  MAX_CONTEXT_TOKENS: number;
  MAX_RESPONSE_TOKENS: number;
  MAX_SUGGESTION_TOKENS: number;
  MAX_PROMPT_TOKENS: number;
  NUM_SUGGESTIONS: number;
  suggestion_style: SuggestionStyle;
  output_format: OutputFormat;
  intent_threshold: number;
  context_strategy: ContextStrategy;
  sliding_window_turns: number;
  compression_level: CompressionLevel;
  compression_threshold_pct: number;
  lock_formulas: boolean;
  lock_code: boolean;
  lock_pinned: boolean;
  budget_mode: BudgetMode;
  tools_enabled: boolean;
  min_observations: number;
  smoothing: number;
  w_rel: number;
  w_aff: number;
  w_lrn: number;
  w_nov: number;
}

export const SettingsPage: React.FC = () => {
  const {
    apiOk,
    apiError,
    config,
    analysis,
    showScores,
    setShowScores,
    showPromptBanner,
    setShowPromptBanner,
    sugView,
    setSugView,
    fontScale,
    setFontScale,
    highContrast,
    setHighContrast,
    themePref,
    setThemePref,
    reducedMotion,
    setReducedMotion,
    setPage,
    refreshAll,
    showToast,
  } = useStudio();

  const [tab, setTab] = useState<SettingsTab>("inference");
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<DraftState | null>(null);

  const syncFromConfig = () => {
    if (!config) return;
    setDraft({
      TEMPERATURE: config.TEMPERATURE,
      TOP_P: config.TOP_P,
      SEED: config.SEED,
      N_THREADS: config.N_THREADS,
      backend: config.N_GPU_LAYERS === 0 ? "CPU" : "CUDA",
      N_GPU_LAYERS: config.N_GPU_LAYERS,
      N_CTX: config.N_CTX,
      MAX_CONTEXT_TOKENS: config.MAX_CONTEXT_TOKENS,
      MAX_RESPONSE_TOKENS: config.MAX_RESPONSE_TOKENS,
      MAX_SUGGESTION_TOKENS: config.MAX_SUGGESTION_TOKENS,
      MAX_PROMPT_TOKENS: config.MAX_PROMPT_TOKENS,
      NUM_SUGGESTIONS: config.NUM_SUGGESTIONS,
      suggestion_style: config.suggestion_style,
      output_format: config.output_format,
      intent_threshold: config.intent_threshold,
      context_strategy: config.context_strategy,
      sliding_window_turns: config.sliding_window_turns,
      compression_level: config.compression_level,
      compression_threshold_pct: config.compression_threshold_pct,
      lock_formulas: config.lock_formulas,
      lock_code: config.lock_code,
      lock_pinned: config.lock_pinned,
      budget_mode: config.budget_mode,
      tools_enabled: config.tools_enabled !== false,
      min_observations: config.min_observations,
      smoothing: config.smoothing,
      w_rel: Math.round(config.ranking_weights.relevance),
      w_aff: Math.round(config.ranking_weights.intent_affinity),
      w_lrn: Math.round(config.ranking_weights.learned),
      w_nov: Math.round(config.ranking_weights.novelty),
    });
  };

  useEffect(() => {
    syncFromConfig();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.config_hash]);

  const patchPayload = useMemo(() => {
    if (!draft) return null;
    return {
      TEMPERATURE: draft.TEMPERATURE,
      TOP_P: draft.TOP_P,
      SEED: draft.SEED,
      N_THREADS: draft.N_THREADS,
      N_GPU_LAYERS: draft.backend === "CPU" ? 0 : draft.N_GPU_LAYERS,
      N_CTX: draft.N_CTX,
      MAX_CONTEXT_TOKENS: draft.MAX_CONTEXT_TOKENS,
      MAX_RESPONSE_TOKENS: draft.MAX_RESPONSE_TOKENS,
      MAX_SUGGESTION_TOKENS: draft.MAX_SUGGESTION_TOKENS,
      MAX_PROMPT_TOKENS: draft.MAX_PROMPT_TOKENS,
      NUM_SUGGESTIONS: draft.NUM_SUGGESTIONS,
      suggestion_style: draft.suggestion_style,
      output_format: draft.output_format,
      intent_threshold: draft.intent_threshold,
      context_strategy: draft.context_strategy,
      sliding_window_turns: draft.sliding_window_turns,
      compression_level: draft.compression_level,
      compression_threshold_pct: draft.compression_threshold_pct,
      lock_formulas: draft.lock_formulas,
      lock_code: draft.lock_code,
      lock_pinned: draft.lock_pinned,
      budget_mode: draft.budget_mode,
      tools_enabled: draft.tools_enabled,
      min_observations: draft.min_observations,
      smoothing: draft.smoothing,
      ranking_weights: {
        relevance: draft.w_rel,
        intent_affinity: draft.w_aff,
        learned: draft.w_lrn,
        novelty: draft.w_nov,
      },
    };
  }, [draft]);

  const isDirty = useMemo(() => {
    if (!config || !patchPayload) return false;
    const current = {
      TEMPERATURE: config.TEMPERATURE,
      TOP_P: config.TOP_P,
      SEED: config.SEED,
      N_THREADS: config.N_THREADS,
      N_GPU_LAYERS: config.N_GPU_LAYERS,
      N_CTX: config.N_CTX,
      MAX_CONTEXT_TOKENS: config.MAX_CONTEXT_TOKENS,
      MAX_RESPONSE_TOKENS: config.MAX_RESPONSE_TOKENS,
      MAX_SUGGESTION_TOKENS: config.MAX_SUGGESTION_TOKENS,
      MAX_PROMPT_TOKENS: config.MAX_PROMPT_TOKENS,
      NUM_SUGGESTIONS: config.NUM_SUGGESTIONS,
      suggestion_style: config.suggestion_style,
      output_format: config.output_format,
      intent_threshold: config.intent_threshold,
      context_strategy: config.context_strategy,
      sliding_window_turns: config.sliding_window_turns,
      compression_level: config.compression_level,
      compression_threshold_pct: config.compression_threshold_pct,
      lock_formulas: config.lock_formulas,
      lock_code: config.lock_code,
      lock_pinned: config.lock_pinned,
      budget_mode: config.budget_mode,
      tools_enabled: config.tools_enabled !== false,
      min_observations: config.min_observations,
      smoothing: config.smoothing,
      ranking_weights: {
        relevance: Math.round(config.ranking_weights.relevance),
        intent_affinity: Math.round(config.ranking_weights.intent_affinity),
        learned: Math.round(config.ranking_weights.learned),
        novelty: Math.round(config.ranking_weights.novelty),
      },
    };
    return JSON.stringify(patchPayload) !== JSON.stringify(current);
  }, [config, patchPayload]);

  if (!apiOk || !config || !draft || !patchPayload) {
    return <div className="if-alert-danger">Yerel API erişilemiyor: {dash(apiError)}</div>;
  }

  const update = <K extends keyof DraftState>(k: K, v: DraftState[K]) => {
    setDraft((prev) => (prev ? { ...prev, [k]: v } : prev));
  };

  const saveAll = async () => {
    setSaving(true);
    try {
      const res = await api.updateConfig(patchPayload);
      await refreshAll();
      showToast(
        res.reload_error
          ? `Ayarlar kaydedildi (model uyarısı: ${res.reload_error}).`
          : "Ayarlar kaydedildi ve backend'e uygulandı.",
      );
    } catch (err) {
      showToast(`Ayarlar reddedildi: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setSaving(false);
    }
  };

  const resetDefaults = async () => {
    const defs = config.defaults;
    if (!defs) return;
    setSaving(true);
    try {
      await api.updateConfig({
        MODEL_PATH: defs.MODEL_PATH,
        TEMPERATURE: defs.TEMPERATURE,
        TOP_P: defs.TOP_P,
        SEED: defs.SEED,
        N_THREADS: defs.N_THREADS,
        N_GPU_LAYERS: defs.N_GPU_LAYERS,
        N_CTX: defs.N_CTX,
        MAX_CONTEXT_TOKENS: defs.MAX_CONTEXT_TOKENS,
        MAX_RESPONSE_TOKENS: defs.MAX_RESPONSE_TOKENS,
        MAX_SUGGESTION_TOKENS: defs.MAX_SUGGESTION_TOKENS,
        MAX_PROMPT_TOKENS: defs.MAX_PROMPT_TOKENS,
        NUM_SUGGESTIONS: defs.NUM_SUGGESTIONS,
        suggestion_style: defs.suggestion_style,
        output_format: defs.output_format,
        intent_threshold: defs.intent_threshold,
        context_strategy: defs.context_strategy,
        sliding_window_turns: defs.sliding_window_turns,
        compression_level: defs.compression_level,
        compression_threshold_pct: defs.compression_threshold_pct,
        lock_formulas: defs.lock_formulas,
        lock_code: defs.lock_code,
        lock_pinned: defs.lock_pinned,
        budget_mode: defs.budget_mode,
        min_observations: defs.min_observations,
        smoothing: defs.smoothing,
        ranking_weights: defs.ranking_weights,
      });
      await refreshAll();
      showToast("Varsayılan yapılandırmaya dönüldü.");
    } catch (err) {
      showToast(`Hata: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setSaving(false);
    }
  };

  const downloadConfig = () => {
    const { defaults: _omit, ...exportCfg } = config;
    const blob = new Blob([JSON.stringify(exportCfg, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "intentflow-config.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const liveIntent = analysis?.budget?.intent ?? "";
  const draftBudget = computeDraftBudget(
    draft.N_CTX,
    draft.budget_mode,
    liveIntent,
    draft.MAX_CONTEXT_TOKENS,
    draft.MAX_PROMPT_TOKENS,
    draft.MAX_RESPONSE_TOKENS,
  );
  const draftWeights = {
    relevance: draft.w_rel,
    intent_affinity: draft.w_aff,
    learned: draft.w_lrn,
    novelty: draft.w_nov,
  };
  const weightSum = draft.w_rel + draft.w_aff + draft.w_lrn + draft.w_nov;

  const { defaults: _d, ...cleanLiveCfg } = config;

  return (
    <div className="if-stack">
      <Tabs.Root value={tab} onValueChange={(v) => setTab(v as SettingsTab)} className="if-stack">
        <Tabs.List className="if-tabs" aria-label="Ayar kategorileri">
          {(
            [
              ["inference", "Inference"],
              ["context", "Bağlam & Bütçe"],
              ["prompt", "Öneri ve prompt"],
              ["ranking", "Ranking"],
              ["learning", "Öğrenme"],
              ["appearance", "Görünüm"],
            ] as ReadonlyArray<[SettingsTab, string]>
          ).map(([id, lbl]) => (
            <Tabs.Trigger key={id} value={id} className="if-tab">
              {lbl}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="inference">
          <div className="if-panel if-stack">
          <h3 style={{ margin: 0 }}>Üretim parametreleri</h3>
          <div className="if-grid-2">
            <div>
              <div className="if-between" style={{ fontSize: 12.5 }}>
                <label htmlFor="set-temperature">Temperature</label>
                <strong className="mono">{draft.TEMPERATURE.toFixed(2)}</strong>
              </div>
              <input
                id="set-temperature"
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={draft.TEMPERATURE}
                style={{ width: "100%" }}
                onChange={(e) => update("TEMPERATURE", Number(e.target.value))}
              />
            </div>
            <div>
              <div className="if-between" style={{ fontSize: 12.5 }}>
                <label htmlFor="set-top-p">Top-P</label>
                <strong className="mono">{draft.TOP_P.toFixed(2)}</strong>
              </div>
              <input
                id="set-top-p"
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={draft.TOP_P}
                style={{ width: "100%" }}
                onChange={(e) => update("TOP_P", Number(e.target.value))}
              />
            </div>
            <div>
              <label htmlFor="set-seed" style={{ display: "block", fontSize: 12.5, marginBottom: 4 }}>Seed</label>
              <input
                id="set-seed"
                type="number"
                className="if-input mono"
                min={0}
                max={2147483647}
                value={draft.SEED}
                onChange={(e) => update("SEED", Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              />
            </div>
            <div>
              <label htmlFor="set-backend" style={{ display: "block", fontSize: 12.5, marginBottom: 4 }}>Çalışma modu</label>
              <select
                id="set-backend"
                className="if-select"
                value={draft.backend}
                onChange={(e) => {
                  const m = e.target.value as "CPU" | "CUDA";
                  update("backend", m);
                  if (m === "CPU") update("N_GPU_LAYERS", 0);
                  else if (draft.N_GPU_LAYERS === 0) update("N_GPU_LAYERS", -1);
                }}
              >
                <option value="CPU">CPU</option>
                <option value="CUDA">CUDA</option>
              </select>
            </div>
            <div>
              <div className="if-between" style={{ fontSize: 12.5 }}>
                <label htmlFor="set-threads">CPU threads (N_THREADS)</label>
                <strong className="mono">{draft.N_THREADS}</strong>
              </div>
              <input
                id="set-threads"
                type="range"
                min={1}
                max={32}
                value={draft.N_THREADS}
                style={{ width: "100%" }}
                onChange={(e) => update("N_THREADS", Number(e.target.value))}
              />
            </div>
            <div>
              {draft.backend === "CPU" ? (
                <small className="if-muted">CPU modunda GPU layers 0 olarak uygulanır.</small>
              ) : (
                <>
                  <div className="if-between" style={{ fontSize: 12.5 }}>
                    <label htmlFor="set-gpu-layers">GPU layers (N_GPU_LAYERS)</label>
                    <strong className="mono">{draft.N_GPU_LAYERS}</strong>
                  </div>
                  <input
                    id="set-gpu-layers"
                    type="range"
                    min={-1}
                    max={64}
                    value={Math.max(-1, Math.min(64, draft.N_GPU_LAYERS))}
                    style={{ width: "100%" }}
                    onChange={(e) => update("N_GPU_LAYERS", Number(e.target.value))}
                  />
                </>
              )}
            </div>
          </div>
          <div className="if-between" style={{ marginTop: 8, paddingTop: 10, borderTop: "1px solid var(--if-border)" }}>
            <div>
              <strong>Yerel Araç Çağırma (Function Calling · ADR 0008)</strong>
              <div className="if-muted" style={{ fontSize: 12 }}>
                Modelin yanıt üretirken salt okunur yerel bağlam, metrik, geçmiş arama ve matematik araçlarını çağırmasına izin verir.
              </div>
            </div>
            <Switch.Root
              className="if-switch"
              aria-label="Yerel araç çağırmayı aç veya kapat"
              checked={draft.tools_enabled}
              onCheckedChange={(checked) => update("tools_enabled", checked)}
            >
              <Switch.Thumb className="if-switch-thumb" />
            </Switch.Root>
          </div>
        </div>
        </Tabs.Content>

        <Tabs.Content value="context">
        <div className="if-stack">
          <div className="if-panel if-stack">
            <h3 style={{ margin: 0 }}>Adaptive Budget Allocation</h3>
            <div className="if-row">
              {VALID_BUDGET_MODES.map((m) => (
                <label key={m} className="if-row" style={{ gap: 6, cursor: "pointer" }}>
                  <input
                    type="radio"
                    name="budget_mode"
                    checked={draft.budget_mode === m}
                    onChange={() => update("budget_mode", m)}
                  />
                  <span>{BUDGET_MODE_LABELS[m]}</span>
                </label>
              ))}
            </div>
            <Budget4LaneBar budget={draftBudget} />
            {draft.MAX_CONTEXT_TOKENS + draft.MAX_RESPONSE_TOKENS > draft.N_CTX && (
              <div className="if-alert-danger">
                Uyarı: Maksimum girdi bağlamı + Maksimum yanıt token'ı, N_CTX sınırını aşıyor; backend kaydı
                reddedecektir.
              </div>
            )}
            <div className="if-grid-2">
              <div>
                <div className="if-between" style={{ fontSize: 12.5 }}>
                  <label>Runtime context (N_CTX)</label>
                  <strong className="mono">{draft.N_CTX}</strong>
                </div>
                <input
                  type="range"
                  min={512}
                  max={16384}
                  step={256}
                  value={draft.N_CTX}
                  style={{ width: "100%" }}
                  onChange={(e) => update("N_CTX", Number(e.target.value))}
                />
              </div>
              <div>
                <div className="if-between" style={{ fontSize: 12.5 }}>
                  <label>Maksimum girdi bağlamı</label>
                  <strong className="mono">{draft.MAX_CONTEXT_TOKENS}</strong>
                </div>
                <input
                  type="range"
                  min={256}
                  max={8192}
                  step={128}
                  value={draft.MAX_CONTEXT_TOKENS}
                  style={{ width: "100%" }}
                  onChange={(e) => update("MAX_CONTEXT_TOKENS", Number(e.target.value))}
                />
              </div>
              <div>
                <div className="if-between" style={{ fontSize: 12.5 }}>
                  <label>Maksimum yanıt token'ı</label>
                  <strong className="mono">{draft.MAX_RESPONSE_TOKENS}</strong>
                </div>
                <input
                  type="range"
                  min={128}
                  max={4096}
                  step={64}
                  value={draft.MAX_RESPONSE_TOKENS}
                  style={{ width: "100%" }}
                  onChange={(e) => update("MAX_RESPONSE_TOKENS", Number(e.target.value))}
                />
              </div>
              <div>
                <div className="if-between" style={{ fontSize: 12.5 }}>
                  <label>Niyet güven eşiği</label>
                  <strong className="mono">{draft.intent_threshold.toFixed(2)}</strong>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={draft.intent_threshold}
                  style={{ width: "100%" }}
                  onChange={(e) => update("intent_threshold", Number(e.target.value))}
                />
              </div>
            </div>
          </div>

          <div className="if-grid-2">
            <div className="if-panel if-stack">
              <h3 style={{ margin: 0 }}>Bağlam Topolojisi</h3>
              <select
                className="if-select"
                value={draft.context_strategy}
                onChange={(e) => update("context_strategy", e.target.value as ContextStrategy)}
              >
                {VALID_STRATEGIES.map((s) => (
                  <option key={s} value={s}>
                    {STRATEGY_LABELS[s]}
                  </option>
                ))}
              </select>
              <div>
                <div className="if-between" style={{ fontSize: 12.5 }}>
                  <label>Sliding Window tur sayısı</label>
                  <strong className="mono">{draft.sliding_window_turns}</strong>
                </div>
                <input
                  type="range"
                  min={1}
                  max={20}
                  value={draft.sliding_window_turns}
                  style={{ width: "100%" }}
                  onChange={(e) => update("sliding_window_turns", Number(e.target.value))}
                />
              </div>
            </div>

            <div className="if-panel if-stack">
              <h3 style={{ margin: 0 }}>Adaptive Context Compression</h3>
              <select
                className="if-select"
                value={draft.compression_level}
                onChange={(e) => update("compression_level", e.target.value as CompressionLevel)}
              >
                {VALID_COMPRESSIONS.map((c) => (
                  <option key={c} value={c}>
                    {COMPRESSION_LABELS[c]}
                  </option>
                ))}
              </select>
              <div>
                <div className="if-between" style={{ fontSize: 12.5 }}>
                  <label>Otomatik sıkıştırma eşiği (%)</label>
                  <strong className="mono">%{draft.compression_threshold_pct}</strong>
                </div>
                <input
                  type="range"
                  min={30}
                  max={95}
                  step={5}
                  value={draft.compression_threshold_pct}
                  style={{ width: "100%" }}
                  onChange={(e) => update("compression_threshold_pct", Number(e.target.value))}
                />
              </div>
              <div className="if-row" style={{ gap: 12, fontSize: 12.5 }}>
                <label className="if-row" style={{ gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={draft.lock_formulas}
                    onChange={(e) => update("lock_formulas", e.target.checked)}
                  />
                  <span>Formüller</span>
                </label>
                <label className="if-row" style={{ gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={draft.lock_code}
                    onChange={(e) => update("lock_code", e.target.checked)}
                  />
                  <span>Kod blokları</span>
                </label>
                <label className="if-row" style={{ gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={draft.lock_pinned}
                    onChange={(e) => update("lock_pinned", e.target.checked)}
                  />
                  <span>Sabitlenen mesajlar</span>
                </label>
              </div>
            </div>
          </div>
        </div>
        </Tabs.Content>

        <Tabs.Content value="prompt">
        <div className="if-panel if-stack">
          <div>
            <h3 style={{ margin: "0 0 4px" }}>Next Query Generation &amp; Prompt Expansion</h3>
            <small className="if-muted">
              Takip önerisi kart sayısı: {draft.NUM_SUGGESTIONS} (1–5 arası ayarlanabilir) · Şablon:{" "}
              {config.PROMPT_TEMPLATE_VERSION}
            </small>
          </div>
          <div>
            <div className="if-between" style={{ fontSize: 12.5, marginBottom: 6 }}>
              <label>Takip önerisi kart sayısı (NUM_SUGGESTIONS)</label>
              <strong className="mono">{draft.NUM_SUGGESTIONS} kart</strong>
            </div>
            <div className="if-segmented" aria-label="Takip kart sayısı">
              {([1, 2, 3, 4, 5] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`if-seg-btn mono ${draft.NUM_SUGGESTIONS === n ? "active" : ""}`}
                  onClick={() => update("NUM_SUGGESTIONS", n)}
                >
                  {n} kart
                </button>
              ))}
            </div>
          </div>
          <div className="if-grid-2">
            <div>
              <label style={{ display: "block", fontSize: 12.5, marginBottom: 4 }}>Öneri stratejisi (M03 / M04)</label>
              <select
                className="if-select"
                value={draft.suggestion_style}
                onChange={(e) => update("suggestion_style", e.target.value as SuggestionStyle)}
              >
                {VALID_SUGGESTION_STYLES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12.5, marginBottom: 4 }}>Varsayılan çıktı biçimi (M05)</label>
              <select
                className="if-select"
                value={draft.output_format}
                onChange={(e) => update("output_format", e.target.value as OutputFormat)}
              >
                {VALID_OUTPUT_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="if-between" style={{ fontSize: 12.5 }}>
                <label>Öneri çıktı bütçesi (MAX_SUGGESTION_TOKENS)</label>
                <strong className="mono">{draft.MAX_SUGGESTION_TOKENS}</strong>
              </div>
              <input
                type="range"
                min={64}
                max={1024}
                step={32}
                value={draft.MAX_SUGGESTION_TOKENS}
                style={{ width: "100%" }}
                onChange={(e) => update("MAX_SUGGESTION_TOKENS", Number(e.target.value))}
              />
            </div>
            <div>
              <div className="if-between" style={{ fontSize: 12.5 }}>
                <label>Prompt bütçesi (MAX_PROMPT_TOKENS)</label>
                <strong className="mono">{draft.MAX_PROMPT_TOKENS}</strong>
              </div>
              <input
                type="range"
                min={128}
                max={4096}
                step={64}
                value={draft.MAX_PROMPT_TOKENS}
                style={{ width: "100%" }}
                onChange={(e) => update("MAX_PROMPT_TOKENS", Number(e.target.value))}
              />
            </div>
          </div>
        </div>
        </Tabs.Content>

        <Tabs.Content value="ranking">
        <div className="if-panel if-stack">
          <h3 style={{ margin: 0 }}>Adaptive Ranking</h3>
          {weightSum > 0 ? (
            <RankingBar weights={draftWeights} />
          ) : (
            <div className="if-alert-danger">En az bir ranking ağırlığı 0'dan büyük olmalıdır.</div>
          )}
          <div className="if-grid-2">
            {(
              [
                ["Bağlam uygunluğu", "w_rel"],
                ["Niyet uygunluğu", "w_aff"],
                ["Geçmiş davranış (öğrenme)", "w_lrn"],
                ["Yenilik", "w_nov"],
              ] as const
            ).map(([label, key]) => (
              <div key={key}>
                <div className="if-between" style={{ fontSize: 12.5 }}>
                  <label>{label}</label>
                  <strong className="mono">{draft[key]}</strong>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={draft[key]}
                  style={{ width: "100%" }}
                  onChange={(e) => update(key, Number(e.target.value))}
                />
              </div>
            ))}
          </div>
        </div>
        </Tabs.Content>

        <Tabs.Content value="learning">
        <div className="if-panel if-stack">
          <h3 style={{ margin: 0 }}>Behavioral Learning</h3>
          <div className="if-grid-2">
            <div>
              <div className="if-between" style={{ fontSize: 12.5 }}>
                <label>Minimum gözlem (min_observations)</label>
                <strong className="mono">{draft.min_observations}</strong>
              </div>
              <input
                type="range"
                min={1}
                max={20}
                value={draft.min_observations}
                style={{ width: "100%" }}
                onChange={(e) => update("min_observations", Number(e.target.value))}
              />
            </div>
            <div>
              <div className="if-between" style={{ fontSize: 12.5 }}>
                <label>Öncül gücü (smoothing)</label>
                <strong className="mono">{draft.smoothing}</strong>
              </div>
              <input
                type="range"
                min={1}
                max={20}
                value={draft.smoothing}
                style={{ width: "100%" }}
                onChange={(e) => update("smoothing", Number(e.target.value))}
              />
            </div>
          </div>
          <div>
            <button type="button" className="if-btn if-btn-sm" onClick={() => setPage("P05")}>
              Davranışsal bellek sayfasına git
            </button>
          </div>
        </div>
        </Tabs.Content>

        <Tabs.Content value="appearance">
        <div className="if-panel if-stack">
          <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Erişilebilirlik ve Görünüm (anında uygulanır)</h2>
          <div className="if-grid-2">
            <div>
              <div style={{ fontSize: "0.875rem", fontWeight: 650, marginBottom: 6 }}>Yazı Boyutu</div>
              <div className="if-segmented" role="group" aria-label="Yazı Boyutu">
                {(
                  [
                    ["100", "Normal (%100)"],
                    ["115", "Büyük (%115)"],
                    ["130", "Çok Büyük (%130)"],
                  ] as ReadonlyArray<[FontScale, string]>
                ).map(([scale, lbl]) => (
                  <button
                    key={scale}
                    type="button"
                    aria-pressed={fontScale === scale}
                    className={`if-seg-btn ${fontScale === scale ? "active" : ""}`}
                    onClick={() => {
                      setFontScale(scale);
                      showToast(`Yazı boyutu %${scale} olarak güncellendi.`);
                    }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div style={{ fontSize: "0.875rem", fontWeight: 650, marginBottom: 6 }}>Tema</div>
              <div className="if-segmented" role="group" aria-label="Tema seçimi">
                {(
                  [
                    ["light", "Açık"],
                    ["dark", "Koyu"],
                    ["auto", "Sistem"],
                  ] as ReadonlyArray<[ThemePref, string]>
                ).map(([pref, lbl]) => (
                  <button
                    key={pref}
                    type="button"
                    aria-pressed={themePref === pref}
                    className={`if-seg-btn ${themePref === pref ? "active" : ""}`}
                    onClick={() => setThemePref(pref)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="if-switch-row">
            <label htmlFor="p08-hc-switch" style={{ fontSize: "0.9375rem", cursor: "pointer" }}>
              Yüksek Kontrast Modu (2px kenarlıklar ve WCAG AAA kontrast)
            </label>
            <Switch.Root
              id="p08-hc-switch"
              className="if-switch"
              checked={highContrast}
              onCheckedChange={setHighContrast}
            >
              <Switch.Thumb className="if-switch-thumb" />
            </Switch.Root>
          </div>
          <div className="if-switch-row">
            <label htmlFor="p08-rm-switch" style={{ fontSize: "0.9375rem", cursor: "pointer" }}>
              Hareketi Azalt (animasyonları ve 3D hareketleri kapatır)
            </label>
            <Switch.Root
              id="p08-rm-switch"
              className="if-switch"
              checked={reducedMotion}
              onCheckedChange={setReducedMotion}
            >
              <Switch.Thumb className="if-switch-thumb" />
            </Switch.Root>
          </div>
          <hr style={{ border: 0, borderTop: "1px solid var(--if-border)", width: "100%", margin: "4px 0" }} />
          <label className="if-row" style={{ cursor: "pointer" }}>
            <input type="checkbox" checked={showScores} onChange={(e) => setShowScores(e.target.checked)} />
            <span>Sohbette öneri skorlarını göster</span>
          </label>
          <label className="if-row" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={showPromptBanner}
              onChange={(e) => setShowPromptBanner(e.target.checked)}
            />
            <span>Son genişletilmiş prompt panelini göster</span>
          </label>
          <div>
            <div style={{ fontSize: "0.875rem", fontWeight: 650, marginBottom: 6 }}>Varsayılan öneri görünümü</div>
            <div className="if-segmented">
              {(
                [
                  ["Geniş", "wide"],
                  ["Kompakt", "compact"],
                  ["Gizle", "hidden"],
                ] as ReadonlyArray<[string, SugViewMode]>
              ).map(([lbl, mode]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={sugView === mode}
                  className={`if-seg-btn ${sugView === mode ? "active" : ""}`}
                  onClick={() => {
                    setSugView(mode);
                    showToast(`Öneri görünümü '${lbl}' olarak güncellendi.`);
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        </div>
        </Tabs.Content>
      </Tabs.Root>

      {isDirty && (
        <div className="if-alert-warn">Kaydedilmemiş yapılandırma değişiklikleri var.</div>
      )}

      <div className="if-row">
        <button
          type="button"
          className="if-btn if-btn-primary"
          disabled={!isDirty || saving || weightSum <= 0}
          onClick={() => void saveAll()}
        >
          Kaydet ve uygula
        </button>
        <button type="button" className="if-btn" disabled={!isDirty || saving} onClick={syncFromConfig}>
          Vazgeç
        </button>
        <button type="button" className="if-btn" disabled={saving} onClick={() => void resetDefaults()}>
          Varsayılana dön
        </button>
        <button type="button" className="if-btn" onClick={downloadConfig}>
          Aktif ayarları JSON indir
        </button>
      </div>

      <div className="if-panel if-stack">
        <h3 style={{ margin: 0 }}>Aktif yapılandırma (canlı backend)</h3>
        <pre className="if-code">{JSON.stringify(cleanLiveCfg, null, 2)}</pre>
      </div>
    </div>
  );
};
