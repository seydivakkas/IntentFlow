import React from "react";
import type { TurnResponse } from "@shared/types";
import { useStudio } from "../context/StudioContext";
import { api, LocalApiError, newRequestKey } from "../lib/api";
import {
  dash,
  findPrediction,
  findSnapshot,
  formatCompressionStatus,
  intentLabel,
  latestExpanded,
  parsePromptSections,
  STRATEGY_LABELS,
} from "../lib/format";
import { Budget4LaneBar } from "./Budget4LaneBar";
import { FidelityMeter } from "./FidelityMeter";

interface LiveInspectorProps {
  latest: TurnResponse | null;
}

export const LiveInspector: React.FC<LiveInspectorProps> = ({ latest }) => {
  const {
    cid,
    config,
    analysis,
    exportData,
    inspectorTab,
    setInspectorTab,
    previewPrompt,
    setPreviewPrompt,
    setPage,
    busy,
    setBusyState,
    refreshAll,
    refreshConversation,
    showToast,
  } = useStudio();

  const snap = findSnapshot(exportData, latest?.turn_id);
  const pred = findPrediction(exportData, snap?.id);
  const snapData = snap?.data ?? {};
  const predData = pred?.data ?? {};

  const toggleFidelityTerm = async (term: string, action: "add" | "remove") => {
    if (!cid) return;
    try {
      await api.fidelityInject(cid, term, action);
      if (previewPrompt?.suggestion_id) {
        try {
          const updated = await api.previewSuggestion(cid, previewPrompt.suggestion_id);
          setPreviewPrompt(updated);
        } catch {
          // ignore
        }
      }
      await refreshConversation(cid);
      showToast(action === "add" ? "Terim Sadakat Kalkanı'na eklendi." : "Terim Sadakat Kalkanı'ndan kaldırıldı.");
    } catch (err) {
      showToast(`Sadakat Kalkanı güncellenemedi: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    }
  };

  const executePreview = async () => {
    if (!cid || !previewPrompt) return;
    setBusyState(true, "Genişletilmiş prompt yerel modelde çalıştırılıyor...");
    try {
      const sid = previewPrompt.suggestion_id;
      setPreviewPrompt(null);
      await api.executeSuggestion(cid, sid, newRequestKey());
      await refreshAll(cid);
      showToast("Öneri genişletilerek çalıştırıldı.");
    } catch (err) {
      showToast(`Çalıştırma hatası: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setBusyState(false);
    }
  };

  const droppedSeen = new Set<string>();
  const droppedItems = (analysis?.fidelity?.items ?? []).filter((it) => {
    if (it.in_context || !it.term.trim() || droppedSeen.has(it.term)) return false;
    droppedSeen.add(it.term);
    return true;
  });
  const injectedSet = new Set(analysis?.injected_terms ?? []);
  const extraInjected = (analysis?.injected_terms ?? []).filter((t) => !droppedSeen.has(t));

  const fallbackExpanded = latest?.expanded_prompt ?? latestExpanded(exportData).expanded;
  const compStatus = analysis ? formatCompressionStatus(analysis) : null;

  return (
    <aside className="if-panel if-stack" style={{ position: "sticky", top: 16 }}>
      <div className="if-between">
        <strong style={{ fontSize: 15 }}>Canlı Boru Hattı</strong>
        <div className="if-segmented">
          <button
            type="button"
            className={`if-seg-btn ${inspectorTab === "context" ? "active" : ""}`}
            onClick={() => setInspectorTab("context")}
          >
            Bağlam
          </button>
          <button
            type="button"
            className={`if-seg-btn ${inspectorTab === "scores" ? "active" : ""}`}
            onClick={() => setInspectorTab("scores")}
          >
            Skorlar
          </button>
          <button
            type="button"
            className={`if-seg-btn ${inspectorTab === "prompt" ? "active" : ""}`}
            onClick={() => setInspectorTab("prompt")}
          >
            Prompt
          </button>
        </div>
      </div>

      {inspectorTab === "context" && (
        <div className="if-stack" style={{ gap: 10 }}>
          {!snap ? (
            <div className="if-panel-soft">
              <small className="if-muted">Bağlam kaydı: -</small>
            </div>
          ) : (
            <div className="if-panel-soft if-stack" style={{ gap: 6 }}>
              <small style={{ fontWeight: 700, color: "var(--if-muted)" }}>TAHMİNİ NİYET (M02)</small>
              <div className="if-between">
                <span className="if-badge">{intentLabel(predData.current)}</span>
                <strong className="mono" style={{ color: "var(--if-accent)" }}>
                  {typeof predData.confidence === "number" ? predData.confidence.toFixed(2) : "-"}
                </strong>
              </div>
              <div className="if-bar">
                <i style={{ width: `${Math.max(0, Math.min(100, (predData.confidence ?? 0) * 100))}%` }} />
              </div>
              <small className="if-muted">
                Sonraki niyet: <strong>{intentLabel(predData.next_intent)}</strong> · Token:{" "}
                <span className="mono">
                  {snapData.token_count ?? snap.token_count} / {config?.MAX_CONTEXT_TOKENS ?? "-"}
                </span>
              </small>
            </div>
          )}

          {analysis ? (
            <div className="if-panel-soft if-stack" style={{ gap: 4 }}>
              <div className="if-between">
                <small style={{ fontWeight: 700, color: "var(--if-muted)" }}>BAĞLAM TOPOLOJİSİ</small>
                <span
                  className={
                    analysis.fill_pct >= 90
                      ? "if-fid-drop"
                      : analysis.compression_triggered || analysis.fill_pct >= analysis.compression_threshold_pct
                        ? "if-fid-warn"
                        : "if-fid-ok"
                  }
                >
                  Doluluk %{analysis.fill_pct.toFixed(1)}
                </span>
              </div>
              <strong style={{ fontSize: 13 }}>{STRATEGY_LABELS[analysis.strategy] ?? analysis.strategy}</strong>
              <small className="if-muted">
                Sıkıştırma:{" "}
                <strong>{compStatus?.label}</strong>
                {!compStatus?.autoTriggered && <> · Eşik %{analysis.compression_threshold_pct}</>} · Çıpa:{" "}
                <strong>{analysis.pinned_message_ids.length}</strong>
              </small>
            </div>
          ) : (
            <div className="if-panel-soft">
              <small className="if-muted">Bağlam topolojisi: -</small>
            </div>
          )}

          <FidelityMeter fidelity={analysis?.fidelity} />

          {droppedItems.length > 0 && (
            <div className="if-stack" style={{ gap: 6 }}>
              <small className="if-muted" style={{ fontWeight: 700 }}>
                Pencere dışına düşen terimler
              </small>
              {droppedItems.map((it) => {
                const isInj = it.injected || injectedSet.has(it.term);
                return (
                  <div key={it.term} className="if-between if-panel-soft" style={{ padding: "7px 10px" }}>
                    <div style={{ minWidth: 0 }}>
                      <span className={`if-fid-chip ${isInj ? "if-fid-warn" : "if-fid-drop"}`}>{it.term}</span>{" "}
                      <small className="if-muted">({it.kind})</small>
                    </div>
                    {isInj ? (
                      <button
                        type="button"
                        className="if-btn if-btn-xs"
                        onClick={() => void toggleFidelityTerm(it.term, "remove")}
                      >
                        Kaldır
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="if-btn if-btn-xs if-btn-primary"
                        onClick={() => void toggleFidelityTerm(it.term, "add")}
                      >
                        +Ekle
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {extraInjected.length > 0 && (
            <div className="if-stack" style={{ gap: 6 }}>
              <small className="if-muted" style={{ fontWeight: 700 }}>
                Aktif Sadakat Kalkanı terimleri
              </small>
              {extraInjected.map((t) => (
                <div key={t} className="if-between if-panel-soft" style={{ padding: "7px 10px" }}>
                  <span className="if-fid-chip if-fid-ok">{t}</span>
                  <button
                    type="button"
                    className="if-btn if-btn-xs"
                    onClick={() => void toggleFidelityTerm(t, "remove")}
                  >
                    Kaldır
                  </button>
                </div>
              ))}
            </div>
          )}

          <Budget4LaneBar budget={analysis?.budget} />

          <button type="button" className="if-btn if-btn-block" onClick={() => setPage("P02")}>
            Tam bağlam analizi (P02)
          </button>
        </div>
      )}

      {inspectorTab === "scores" && (
        <div className="if-stack" style={{ gap: 10 }}>
          {!latest?.suggestions?.length ? (
            <div className="if-panel-soft">
              <small className="if-muted">Öneri skoru: -</small>
            </div>
          ) : (
            <>
              {latest.suggestions.map((card) => (
                <div key={card.id} className="if-panel-soft if-stack" style={{ gap: 6 }}>
                  <div className="if-between">
                    <span className="if-badge">{intentLabel(card.intent)}</span>
                    <strong className="mono" style={{ color: "var(--if-accent)" }}>
                      #{card.rank} · {card.score.toFixed(3)}
                    </strong>
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{card.label}</div>
                  <small className="if-muted">{dash(card.features?.reason)}</small>
                  {(
                    [
                      ["Bağlam", card.features?.relevance ?? 0],
                      ["Niyet", card.features?.intent_affinity ?? 0],
                      ["Öğrenme", card.features?.learned ?? 0],
                      ["Yenilik", card.features?.novelty ?? 0],
                    ] as const
                  ).map(([lbl, val]) => (
                    <div key={lbl}>
                      <div className="if-between" style={{ fontSize: 11.5 }}>
                        <span className="if-muted">{lbl}</span>
                        <strong className="mono">{val.toFixed(2)}</strong>
                      </div>
                      <div className="if-bar" style={{ height: 5 }}>
                        <i style={{ width: `${Math.max(0, Math.min(100, val * 100))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              ))}
              <button type="button" className="if-btn if-btn-block" onClick={() => setPage("P03")}>
                Öneri laboratuvarı (P03)
              </button>
            </>
          )}
        </div>
      )}

      {inspectorTab === "prompt" && (
        <div className="if-stack" style={{ gap: 10 }}>
          {previewPrompt?.expanded_prompt ? (
            <>
              <div className="if-panel-soft if-stack" style={{ gap: 5 }}>
                <div className="if-between">
                  <span className="if-pill if-pill-accent">Önizleme (çalıştırılmadı)</span>
                  <span className="if-badge">{intentLabel(previewPrompt.intent)}</span>
                </div>
                <strong style={{ fontSize: 13 }}>{previewPrompt.label}</strong>
                <small className="if-muted">
                  Şablon: {dash(previewPrompt.expanded_prompt.template_version)} · Token:{" "}
                  {dash(previewPrompt.expanded_prompt.token_count)}
                </small>
              </div>
              {parsePromptSections(previewPrompt.expanded_prompt.text).map((sec, i) => (
                <div
                  key={i}
                  className={`if-psec ${sec.title.toUpperCase().includes("SADAKAT KALKANI") ? "shield" : ""}`}
                >
                  <div className="if-psec-title">{sec.title}</div>
                  <div className="if-psec-body">{sec.body}</div>
                </div>
              ))}
              <button
                type="button"
                className="if-btn if-btn-primary if-btn-block"
                disabled={busy}
                onClick={() => void executePreview()}
              >
                Bu öneriyi şimdi çalıştır
              </button>
            </>
          ) : fallbackExpanded ? (
            <>
              <small className="if-muted">
                Son çalıştırılan · Şablon: {dash(fallbackExpanded.template_version)} · Token:{" "}
                {dash(fallbackExpanded.token_count)}
              </small>
              {parsePromptSections(fallbackExpanded.text).map((sec, i) => (
                <div
                  key={i}
                  className={`if-psec ${sec.title.toUpperCase().includes("SADAKAT KALKANI") ? "shield" : ""}`}
                >
                  <div className="if-psec-title">{sec.title}</div>
                  <div className="if-psec-body">{sec.body}</div>
                </div>
              ))}
              <button type="button" className="if-btn if-btn-block" onClick={() => setPage("P04")}>
                Prompt laboratuvarı (P04)
              </button>
            </>
          ) : (
            <div className="if-panel-soft">
              <small className="if-muted">
                Genişletilmiş prompt: - (Bir kartta Önizle'ye basın veya öneri çalıştırın.)
              </small>
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
