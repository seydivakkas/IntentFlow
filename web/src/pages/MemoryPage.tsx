import React, { useState } from "react";
import { INTENTS } from "@shared/types";
import { useStudio } from "../context/StudioContext";
import { api, LocalApiError } from "../lib/api";
import { EVENT_LABELS, eventCounts, intentLabel } from "../lib/format";

export const MemoryPage: React.FC = () => {
  const {
    cid,
    conversationData,
    exportData,
    busy,
    setBusyState,
    setLastConsent,
    setPage,
    refreshAll,
    showToast,
  } = useStudio();

  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!cid || !conversationData) {
    return (
      <div className="if-panel">
        <p className="if-muted" style={{ margin: 0 }}>
          Davranışsal bellek için önce bir konuşma seçin veya oluşturun.
        </p>
      </div>
    );
  }

  const convo = conversationData.conversation;
  const enabled = Boolean(convo.consent);
  const epoch = Number(convo.learning_epoch);
  const events = exportData?.behavior_events ?? [];
  const currentEvents = events.filter((e) => e.epoch === epoch);
  const counts = eventCounts(events, epoch);

  const impressions = currentEvents.filter((e) => e.event_type === "impression").length;
  const clicks = currentEvents.filter((e) => e.event_type === "click").length;

  const toggleConsent = async () => {
    setBusyState(true, "Öğrenme ayarı güncelleniyor...");
    try {
      const next = !enabled;
      await api.resetLearning(cid, next);
      setLastConsent(next);
      await refreshAll(cid);
      showToast(next ? "Öğrenme etkinleştirildi." : "Öğrenme kapatıldı.");
    } catch (err) {
      showToast(`Hata: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setBusyState(false);
    }
  };

  const resetEpoch = async () => {
    setBusyState(true, "Öğrenme dönemi sıfırlanıyor...");
    try {
      await api.resetLearning(cid, enabled);
      await refreshAll(cid);
      showToast("Öğrenme dönemi sıfırlandı.");
    } catch (err) {
      showToast(`Hata: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setBusyState(false);
    }
  };

  const downloadExport = () => {
    const blob = new Blob([JSON.stringify(exportData ?? {}, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "intentflow-conversation.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const deleteConvo = async () => {
    if (!confirmDelete) return;
    setBusyState(true, "Konuşma siliniyor...");
    try {
      await api.deleteConversation(cid);
      setConfirmDelete(false);
      await refreshAll(null);
      showToast("Konuşma silindi.");
      setPage("P01");
    } catch (err) {
      showToast(`Silme hatası: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setBusyState(false);
    }
  };

  return (
    <div className="if-stack">
      <div className="if-panel if-between">
        <div>
          <h3 style={{ margin: "0 0 4px" }}>Davranışsal öğrenme</h3>
          <small className="if-muted">
            Yalnız bu konuşmada, yerel; model ağırlıkları değişmez. Açma/kapama yeni dönem başlatır.
          </small>
        </div>
        <button
          type="button"
          className={`if-btn ${enabled ? "" : "if-btn-primary"}`}
          disabled={busy}
          onClick={() => void toggleConsent()}
        >
          {enabled ? "Öğrenmeyi kapat" : "Öğrenmeyi etkinleştir"}
        </button>
      </div>

      <div className="if-tiles">
        <div className="if-tile">
          <div className="if-tile-label">Gösterim</div>
          <div className="if-tile-val">{impressions}</div>
          <div className="if-tile-sub">Dönem {epoch}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Tıklama</div>
          <div className="if-tile-val">{clicks}</div>
          <div className="if-tile-sub">Dönem {epoch}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Dönem</div>
          <div className="if-tile-val">{epoch}</div>
          <div className="if-tile-sub">Aktif öğrenme dönemi</div>
        </div>
      </div>

      <div className="if-panel if-stack">
        <h3 style={{ margin: 0 }}>Niyet tercihleri ({INTENTS.length} kategori)</h3>
        <div className="if-grid-2" style={{ gap: 8 }}>
          {INTENTS.map((key) => {
            const s = counts[key];
            return (
              <div key={key} className="if-between if-panel-soft" style={{ padding: "8px 12px" }}>
                <span className="if-badge">{intentLabel(key)}</span>
                <small className="mono if-muted">
                  {s.impressions} gösterim · {s.clicks + s.likes} olumlu · {s.dislikes} olumsuz
                </small>
              </div>
            );
          })}
        </div>
      </div>

      <div className="if-panel if-stack">
        <h3 style={{ margin: 0 }}>Olay geçmişi</h3>
        {currentEvents.length === 0 ? (
          <small className="if-muted">Henüz olay yok.</small>
        ) : (
          <table className="if-table">
            <thead>
              <tr>
                <th>Zaman</th>
                <th>Niyet</th>
                <th>Olay</th>
              </tr>
            </thead>
            <tbody>
              {[...currentEvents]
                .slice(-15)
                .reverse()
                .map((e) => (
                  <tr key={e.id}>
                    <td className="mono">{e.created_at.slice(11, 19)}</td>
                    <td>{intentLabel(e.intent)}</td>
                    <td>{EVENT_LABELS[e.event_type] ?? e.event_type}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="if-grid-3">
        <button type="button" className="if-btn" disabled={busy} onClick={() => void resetEpoch()}>
          Öğrenmeyi sıfırla
        </button>
        <button type="button" className="if-btn" onClick={downloadExport}>
          Olayları JSON indir
        </button>
        <button type="button" className="if-btn" onClick={() => setPage("P08")}>
          Öğrenme ayarları
        </button>
      </div>

      <div className="if-panel if-stack">
        <h3 style={{ margin: 0 }}>Konuşmayı sil</h3>
        <label className="if-row" style={{ cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={confirmDelete}
            onChange={(e) => setConfirmDelete(e.target.checked)}
          />
          <span>Bu konuşmayı ve bağlı verileri silmeyi onayla</span>
        </label>
        <div>
          <button
            type="button"
            className="if-btn if-btn-danger"
            disabled={!confirmDelete || busy}
            onClick={() => void deleteConvo()}
          >
            Konuşmayı sil
          </button>
        </div>
      </div>
    </div>
  );
};
