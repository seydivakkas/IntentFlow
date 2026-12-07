import React from "react";
import { RankingBar } from "../components/RankingBar";
import { SparkBar } from "../components/SparkBar";
import { useStudio } from "../context/StudioContext";
import { api, LocalApiError, newRequestKey } from "../lib/api";
import { dash, intentLabel } from "../lib/format";

export const SuggestionsPage: React.FC = () => {
  const {
    cid,
    health,
    config,
    conversationData,
    busy,
    setBusyState,
    setPage,
    setPreviewPrompt,
    setDraftEditText,
    setDraftEditOpen,
    refreshAll,
    showToast,
  } = useStudio();

  if (!cid || !conversationData) {
    return (
      <div className="if-panel">
        <p className="if-muted" style={{ margin: 0 }}>
          Öneri laboratuvarı için önce bir konuşma seçin veya oluşturun.
        </p>
      </div>
    );
  }

  const runtime = health?.runtime;
  const latest = conversationData.latest;
  const enabled = Boolean(conversationData.conversation.consent);
  const suggestions = latest?.suggestions ?? [];
  const firstFeat = suggestions[0]?.features;
  const weightsVersion = dash(firstFeat?.weights_version ?? runtime?.ranking_version);
  const minObs = dash(firstFeat?.minimum_observations ?? runtime?.minimum_observations);
  const weights = firstFeat?.weights ?? runtime?.ranking_weights;

  const execCard = async (sid: string) => {
    setPreviewPrompt(null);
    setBusyState(true, "Öneri çalıştırılıyor...");
    try {
      await api.executeSuggestion(cid, sid, newRequestKey());
      await refreshAll(cid);
      setPage("P01");
    } catch (err) {
      showToast(`Hata: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setBusyState(false);
    }
  };

  const inspectPrompt = async (sid: string) => {
    try {
      const prev = await api.previewSuggestion(cid, sid);
      setPreviewPrompt(prev);
      setPage("P04");
    } catch (err) {
      showToast(`Önizleme alınamadı: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    }
  };

  const sendFb = async (sid: string, rating: 1 | -1) => {
    try {
      await api.feedback(cid, sid, rating);
      await refreshAll(cid);
      showToast("Geri bildirim kaydedildi.");
    } catch (err) {
      showToast(`Geri bildirim hatası: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    }
  };

  return (
    <div className="if-stack">
      <div className="if-tiles">
        <div className="if-tile">
          <div className="if-tile-label">Aday</div>
          <div className="if-tile-val">{suggestions.length || "-"}</div>
          <div className="if-tile-sub">Aktif hedef: {config?.NUM_SUGGESTIONS ?? suggestions.length} kart (1–5)</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Ranking</div>
          <div className="if-tile-val">{weightsVersion}</div>
          <div className="if-tile-sub">Dinamik ağırlıklı skor</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Öğrenme</div>
          <div className="if-tile-val">{enabled ? "Açık" : "Kapalı"}</div>
          <div className="if-tile-sub">Yalnız bu konuşmada</div>
        </div>
      </div>

      <div className="if-panel if-stack">
        <div className="if-between">
          <h3 style={{ margin: 0 }}>Aktif Sıralama Ağırlıkları</h3>
          <button type="button" className="if-btn if-btn-sm" onClick={() => setPage("P08")}>
            Ağırlıkları düzenle
          </button>
        </div>
        <RankingBar weights={weights} />
        <small className="if-muted">
          Sürüm: {weightsVersion} · Minimum gözlem: {minObs}
        </small>
      </div>

      {!latest || latest.status !== "complete" || suggestions.length === 0 ? (
        <div className="if-panel">
          <p className="if-muted" style={{ margin: 0 }}>
            Henüz tamamlanmış öneri seti yok.
          </p>
        </div>
      ) : (
        suggestions.map((card) => (
          <div key={card.id} className="if-panel if-stack">
            <div className="if-between">
              <div className="if-row">
                <span className="if-badge">{intentLabel(card.intent)}</span>
                <strong>
                  #{card.rank} · {card.label}
                </strong>
              </div>
              <strong className="mono" style={{ color: "var(--if-accent)", fontSize: 16 }}>
                {card.score.toFixed(3)}
              </strong>
            </div>

            <div className="if-muted" style={{ fontSize: 12.5 }}>
              {dash(card.features?.reason)} · Kaynak: {dash(card.source)} · Gözlem sayısı:{" "}
              {dash(card.features?.observations)}
            </div>
            <SparkBar features={card.features} />

            <div className="if-grid-2">
              {(
                [
                  ["Bağlam uygunluğu", card.features?.relevance ?? 0],
                  ["Niyet uygunluğu", card.features?.intent_affinity ?? 0],
                  ["Öğrenilmiş tercih", card.features?.learned ?? 0],
                  ["Yenilik", card.features?.novelty ?? 0],
                ] as const
              ).map(([title, val]) => (
                <div key={title}>
                  <div className="if-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
                    <span className="if-muted">{title}</span>
                    <strong className="mono">{val.toFixed(2)}</strong>
                  </div>
                  <div className="if-bar">
                    <i style={{ width: `${Math.max(0, Math.min(100, val * 100))}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="if-row">
              <button
                type="button"
                className="if-btn if-btn-primary if-btn-sm"
                disabled={busy}
                onClick={() => void execCard(card.id)}
              >
                Öneriyi çalıştır
              </button>
              <button
                type="button"
                className="if-btn if-btn-sm"
                disabled={busy}
                onClick={() => {
                  setDraftEditText(card.label);
                  setDraftEditOpen(true);
                  showToast("Öneri sohbet taslak kutusuna aktarıldı.");
                  setPage("P01");
                }}
              >
                Taslağa aktar
              </button>
              <button
                type="button"
                className="if-btn if-btn-sm"
                disabled={busy}
                onClick={() => void inspectPrompt(card.id)}
              >
                Promptu incele
              </button>
              <button
                type="button"
                className="if-btn if-btn-sm"
                disabled={busy || !enabled}
                onClick={() => void sendFb(card.id, 1)}
              >
                Uygun
              </button>
              <button
                type="button"
                className="if-btn if-btn-sm"
                disabled={busy || !enabled}
                onClick={() => void sendFb(card.id, -1)}
              >
                Uygun değil
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  );
};
