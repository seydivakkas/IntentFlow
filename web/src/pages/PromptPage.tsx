import React, { useState } from "react";
import { Budget4LaneBar } from "../components/Budget4LaneBar";
import { FidelityMeter } from "../components/FidelityMeter";
import { useStudio } from "../context/StudioContext";
import { api, LocalApiError, newRequestKey } from "../lib/api";
import {
  dash,
  FIDELITY_KIND_LABELS,
  latestExpanded,
  parsePromptSections,
  shortHash,
} from "../lib/format";

export const PromptPage: React.FC = () => {
  const {
    cid,
    config,
    analysis,
    exportData,
    previewPrompt,
    setPreviewPrompt,
    busy,
    setBusyState,
    setPage,
    refreshAll,
    refreshConversation,
    showToast,
  } = useStudio();

  const [sourceMode, setSourceMode] = useState<"preview" | "executed">("preview");
  const [viewMode, setViewMode] = useState<"structured" | "raw">("structured");

  if (!cid) {
    return (
      <div className="if-panel">
        <p className="if-muted" style={{ margin: 0 }}>
          Prompt laboratuvarı için önce bir konuşma seçin.
        </p>
      </div>
    );
  }

  const { turn, expanded: executedExpanded } = latestExpanded(exportData);
  const previewExpanded = previewPrompt?.expanded_prompt ?? null;
  const showingPreview =
    previewExpanded && executedExpanded ? sourceMode === "preview" : Boolean(previewExpanded);
  const expanded = showingPreview ? previewExpanded : executedExpanded;

  const fidelity = analysis?.fidelity ?? null;
  const fidItems = fidelity?.items ?? [];
  const injectedTerms = analysis?.injected_terms ?? [];
  const droppedItems = fidItems.filter((i) => !i.in_context && !i.injected);

  const mutateShield = async (term: string, action: "add" | "remove") => {
    try {
      await api.fidelityInject(cid, term, action);
      if (previewPrompt?.suggestion_id) {
        try {
          const refreshed = await api.previewSuggestion(cid, previewPrompt.suggestion_id);
          setPreviewPrompt(refreshed);
        } catch {
          // ignore
        }
      }
      await refreshConversation(cid);
      showToast(
        action === "add"
          ? `'${term}' Sadakat Kalkanı'na eklendi.`
          : `'${term}' Sadakat Kalkanı'ndan kaldırıldı.`,
      );
    } catch (err) {
      showToast(`Sadakat Kalkanı güncellenemedi: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    }
  };

  const execPreview = async () => {
    if (!previewPrompt) return;
    setBusyState(true, "Genişletilmiş prompt yerel modelde çalıştırılıyor...");
    try {
      const sid = previewPrompt.suggestion_id;
      setPreviewPrompt(null);
      await api.executeSuggestion(cid, sid, newRequestKey());
      await refreshAll(cid);
      setPage("P01");
    } catch (err) {
      showToast(`Hata: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setBusyState(false);
    }
  };

  const shortQuery = showingPreview
    ? previewPrompt?.label ?? ""
    : (turn?.messages.find((m) => m.role === "user")?.content ?? "");

  return (
    <div className="if-stack">
      {previewExpanded && executedExpanded && (
        <div className="if-segmented" style={{ alignSelf: "flex-start" }}>
          <button
            type="button"
            className={`if-seg-btn ${sourceMode === "preview" ? "active" : ""}`}
            onClick={() => setSourceMode("preview")}
          >
            Önizlenen aday
          </button>
          <button
            type="button"
            className={`if-seg-btn ${sourceMode === "executed" ? "active" : ""}`}
            onClick={() => setSourceMode("executed")}
          >
            Son çalıştırılan
          </button>
        </div>
      )}

      {/* Sadakat Kalkanı */}
      <div className="if-panel if-stack">
        <h3 style={{ margin: 0 }}>Sadakat Kalkanı (Context Fidelity Guard)</h3>
        <FidelityMeter fidelity={fidelity} />
        {droppedItems.length > 0 && (
          <>
            <div className="if-alert-danger">
              Pencere dışına düşen {droppedItems.length} kritik terim/kısıt tespit edildi.{" "}
              <strong>KISITLAR &amp; SADAKAT KALKANI</strong> bloğuna geri ekleyin.
            </div>
            {droppedItems.map((item, i) => (
              <div key={`${item.term}-${i}`} className="if-alert-danger if-between" style={{ padding: "8px 12px" }}>
                <div className="if-row">
                  <span className="if-pill">{FIDELITY_KIND_LABELS[item.kind] ?? item.kind}</span>
                  <span className="if-fid-chip">{item.term}</span>
                  <span className="if-fid-drop">Pencere dışı</span>
                </div>
                <button
                  type="button"
                  className="if-btn if-btn-primary if-btn-xs"
                  disabled={busy}
                  onClick={() => void mutateShield(item.term, "add")}
                >
                  +Ekle / Geri Ekle
                </button>
              </div>
            ))}
          </>
        )}

        {injectedTerms.length > 0 && (
          <div className="if-stack" style={{ gap: 6 }}>
            <small className="if-muted">
              Aktif kalkan terimleri ({injectedTerms.length}) — sonraki genişletme ve önizlemelere otomatik eklenir
            </small>
            {injectedTerms.map((term) => (
              <div key={term} className="if-panel-soft if-between" style={{ padding: "7px 12px" }}>
                <div className="if-row">
                  <span className="if-fid-chip if-fid-ok">{term}</span>
                  <span className="if-fid-ok">Kalkan aktif</span>
                </div>
                <button
                  type="button"
                  className="if-btn if-btn-xs"
                  disabled={busy}
                  onClick={() => void mutateShield(term, "remove")}
                >
                  Kaldır
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {!expanded ? (
        <div className="if-panel if-between">
          <span>Henüz bir öneri çalıştırılmadı veya önizlenmedi.</span>
          <button type="button" className="if-btn if-btn-sm" onClick={() => setPage("P01")}>
            Sohbete git
          </button>
        </div>
      ) : (
        <>
          <div className="if-panel if-stack" style={{ gap: 6 }}>
            <div className="if-between">
              <small className="if-muted" style={{ fontWeight: 700 }}>
                KISA SORGU
              </small>
              {showingPreview && <span className="if-pill if-pill-accent">Önizleme (çalıştırılmadı)</span>}
            </div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{dash(shortQuery)}</div>
          </div>

          <div style={{ textAlign: "center", color: "var(--if-accent)", fontWeight: 700, fontSize: 12.5 }}>
            ↓ Dynamic Prompt Expansion ↓
          </div>

          <div className="if-panel if-stack">
            <div className="if-between">
              <h3 style={{ margin: 0 }}>Genişletilmiş prompt · {dash(expanded.template_version)}</h3>
              <div className="if-segmented">
                <button
                  type="button"
                  className={`if-seg-btn ${viewMode === "structured" ? "active" : ""}`}
                  onClick={() => setViewMode("structured")}
                >
                  Yapılandırılmış
                </button>
                <button
                  type="button"
                  className={`if-seg-btn ${viewMode === "raw" ? "active" : ""}`}
                  onClick={() => setViewMode("raw")}
                >
                  Ham
                </button>
              </div>
            </div>

            {viewMode === "raw" ? (
              <pre className="if-code">{expanded.text || "-"}</pre>
            ) : (
              <div className="if-grid-2">
                {parsePromptSections(expanded.text).map((sec, idx) => (
                  <div
                    key={idx}
                    className={`if-psec ${sec.title.toUpperCase().includes("SADAKAT KALKANI") ? "shield" : ""}`}
                  >
                    <div className="if-psec-title">{sec.title}</div>
                    <div className="if-psec-body">{sec.body}</div>
                  </div>
                ))}
              </div>
            )}

            <small className="if-muted mono">
              {dash(expanded.token_count)} token · prompt {shortHash(expanded.prompt_hash)} · şablon{" "}
              {shortHash(expanded.template_hash)}
            </small>

            <div className="if-row">
              {showingPreview && (
                <>
                  <button
                    type="button"
                    className="if-btn if-btn-primary if-btn-sm"
                    disabled={busy}
                    onClick={() => void execPreview()}
                  >
                    Bu öneriyi şimdi çalıştır
                  </button>
                  <button type="button" className="if-btn if-btn-sm" onClick={() => setPreviewPrompt(null)}>
                    Önizlemeyi temizle
                  </button>
                </>
              )}
              <button type="button" className="if-btn if-btn-sm" onClick={() => setPage("P01")}>
                Sohbete dön
              </button>
            </div>
          </div>
        </>
      )}

      <div className="if-tiles">
        <div className="if-tile">
          <div className="if-tile-label">Token sınırı</div>
          <div className="if-tile-val">{dash(config?.MAX_PROMPT_TOKENS)}</div>
          <div className="if-tile-sub">Aktif yapılandırma</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Token sayısı</div>
          <div className="if-tile-val">{expanded ? expanded.token_count : "-"}</div>
          <div className="if-tile-sub">{showingPreview ? "Önizleme" : "Son genişletme"}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Çıktı biçimi</div>
          <div className="if-tile-val" style={{ fontSize: 15 }}>
            {dash(config?.output_format)}
          </div>
          <div className="if-tile-sub">M05</div>
        </div>
      </div>

      <div className="if-panel if-stack">
        <h3 style={{ margin: 0 }}>4 Şeritli Bütçe Dağılımı</h3>
        <Budget4LaneBar budget={analysis?.budget} />
      </div>
    </div>
  );
};
