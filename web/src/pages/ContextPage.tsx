import React, { useEffect, useState } from "react";
import {
  VALID_COMPRESSIONS,
  VALID_STRATEGIES,
  type CompressionLevel,
  type ContextStrategy,
} from "@shared/types";
import { Budget4LaneBar } from "../components/Budget4LaneBar";
import { FidelityMeter } from "../components/FidelityMeter";
import { ContextTopology3D } from "../components/three/ContextTopology3D";
import { useStudio } from "../context/StudioContext";
import { api, LocalApiError } from "../lib/api";
import {
  COMPRESSION_LABELS,
  dash,
  FIDELITY_KIND_LABELS,
  findPrediction,
  findSnapshot,
  formatCompressionStatus,
  intentLabel,
  shortHash,
  STRATEGY_LABELS,
} from "../lib/format";

export const ContextPage: React.FC = () => {
  const {
    cid,
    config,
    conversationData,
    analysis,
    exportData,
    resolvedTheme,
    enable3D,
    setPage,
    refreshAll,
    refreshConversation,
    showToast,
  } = useStudio();

  const [strategy, setStrategy] = useState<ContextStrategy>("anchor_recent");
  const [windowTurns, setWindowTurns] = useState(4);
  const [compLevel, setCompLevel] = useState<CompressionLevel>("none");
  const [compThr, setCompThr] = useState(75);
  const [lockFormulas, setLockFormulas] = useState(true);
  const [lockCode, setLockCode] = useState(true);
  const [lockPinned, setLockPinned] = useState(true);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!config) return;
    setStrategy(config.context_strategy);
    setWindowTurns(config.sliding_window_turns);
    setCompLevel(config.compression_level);
    setCompThr(config.compression_threshold_pct);
    setLockFormulas(config.lock_formulas);
    setLockCode(config.lock_code);
    setLockPinned(config.lock_pinned);
  }, [config?.config_hash]);

  if (!cid || !conversationData) {
    return (
      <div className="if-panel">
        <p className="if-muted" style={{ margin: 0 }}>
          Bağlam analizi için önce Akıllı sohbet ekranından bir konuşma seçin veya oluşturun.
        </p>
      </div>
    );
  }

  const latest = conversationData.latest;
  const snap = findSnapshot(exportData, latest?.turn_id);
  const pred = findPrediction(exportData, snap?.id);
  const snapData = snap?.data ?? {};
  const predData = pred?.data ?? {};

  const tokenCount = snapData.token_count ?? snap?.token_count;
  const maxCtx = config?.MAX_CONTEXT_TOKENS;
  const budgetText =
    tokenCount !== undefined && maxCtx !== undefined ? `${tokenCount} / ${maxCtx}` : dash(tokenCount);

  const fidelity = analysis?.fidelity ?? null;
  const compStatus = analysis ? formatCompressionStatus(analysis) : null;
  const selectedRow = selectedMessageId
    ? (analysis?.audit_rows.find((row) => row.message_id === selectedMessageId) ?? null)
    : null;
  const fidItems = fidelity?.items ?? [];
  const injectedTerms = analysis?.injected_terms ?? [];
  const droppedItems = fidItems.filter((i) => !i.in_context && !i.injected);
  const seenTerms = new Set(fidItems.map((i) => i.term));
  const extraInjected = injectedTerms.filter((t) => !seenTerms.has(t));

  const applyPatch = async (patch: Record<string, unknown>, msg: string) => {
    setSaving(true);
    try {
      await api.updateConfig(patch);
      await refreshAll(cid);
      showToast(msg);
    } catch (err) {
      showToast(`Yapılandırma güncellenemedi: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setSaving(false);
    }
  };

  const togglePin = async (messageId: string, nextPinned: boolean) => {
    try {
      await api.pinMessage(cid, messageId, nextPinned);
      await refreshConversation(cid);
      showToast(nextPinned ? "Mesaj çıpa olarak sabitlendi." : "Mesaj sabitlemesi kaldırıldı.");
    } catch (err) {
      showToast(`Sabitleme güncellenemedi: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    }
  };

  const injectTerm = async (term: string, action: "add" | "remove") => {
    try {
      await api.fidelityInject(cid, term, action);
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

  const snapshotLines: string[] = [];
  for (const item of snapData.history ?? []) {
    snapshotLines.push(`${item.role ?? "user"}: ${item.content ?? ""}`);
  }
  if (snapData.current_query) snapshotLines.push(`user: ${snapData.current_query}`);
  if (snapData.answer) snapshotLines.push(`assistant: ${snapData.answer}`);

  return (
    <div className="if-stack">
      {/* 6 KPI Tiles */}
      <div className="if-tiles">
        <div className="if-tile">
          <div className="if-tile-label">Bağlam token'ı</div>
          <div className="if-tile-val">{budgetText}</div>
          <div className="if-tile-sub">{snap ? (snapData.truncated ? "Kırpıldı" : "Bütçe içinde") : "Henüz tur yok"}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Bağlam Doluluğu</div>
          <div className="if-tile-val">{analysis ? `%${analysis.fill_pct.toFixed(1)}` : "-"}</div>
          <div className="if-tile-sub">
            {analysis
              ? `Eşik %${analysis.compression_threshold_pct}${
                  compStatus?.autoTriggered
                    ? " · Oto-sıkıştırma aktif"
                    : analysis.compression_triggered
                      ? " · Sıkıştırma aktif"
                      : ""
                }`
              : "-"}
          </div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Fidelity Skoru</div>
          <div className="if-tile-val">{fidelity ? `%${fidelity.score_pct.toFixed(1)}` : "-"}</div>
          <div className="if-tile-sub">
            {fidelity
              ? fidelity.total_items > 0
                ? `${fidelity.preserved_count} korunan · ${fidelity.dropped_count} düşen`
                : "Çıkarılmış kısıt yok"
              : "-"}
          </div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Mevcut niyet</div>
          <div className="if-tile-val" style={{ fontSize: 16 }}>
            {predData.current ? intentLabel(predData.current) : "-"}
          </div>
          <div className="if-tile-sub">{dash(predData.source)}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Sonraki niyet</div>
          <div className="if-tile-val" style={{ fontSize: 16 }}>
            {predData.next_intent ? intentLabel(predData.next_intent) : "-"}
          </div>
          <div className="if-tile-sub">{snap ? "M02" : "Henüz tur yok"}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Aktif topoloji</div>
          <div className="if-tile-val" style={{ fontSize: 14 }}>
            {analysis ? STRATEGY_LABELS[analysis.strategy] : "-"}
          </div>
          <div className="if-tile-sub">{compStatus ? compStatus.label : "-"}</div>
        </div>
      </div>

      {/* Interactive 3D Context Topology Graph */}
      <ContextTopology3D
        enabled={enable3D}
        strategy={analysis?.strategy ?? strategy}
        auditRows={analysis?.audit_rows ?? []}
        selectedId={selectedRow?.message_id ?? null}
        theme={resolvedTheme}
        onSelectMessage={(row) => setSelectedMessageId(row.message_id)}
      />

      {selectedRow && (
        <div className="if-panel-soft if-between">
          <div style={{ minWidth: 0 }}>
            <strong>
              Seçili 3D Düğüm · T{selectedRow.turn_index} ({selectedRow.role === "user" ? "SEN" : "ASİSTAN"})
            </strong>
            <div className="if-muted" style={{ fontSize: 12.5 }}>
              {selectedRow.preview} · <span className="mono">{selectedRow.tokens} tok</span> · w=
              {selectedRow.weight.toFixed(2)} ({selectedRow.reason})
            </div>
          </div>
          <div className="if-row">
            <button
              type="button"
              className={`if-btn if-btn-sm ${selectedRow.pinned ? "" : "if-btn-primary"}`}
              onClick={() => void togglePin(selectedRow.message_id, !selectedRow.pinned)}
            >
              {selectedRow.pinned ? "Sabiti kaldır" : "Çıpa olarak sabitle"}
            </button>
            <button type="button" className="if-btn if-btn-sm" onClick={() => setSelectedMessageId(null)}>
              Kapat
            </button>
          </div>
        </div>
      )}

      {/* 1) Context Strategy Manager & 2) Adaptive Context Compression */}
      <div className="if-grid-2">
        <div className="if-panel if-stack">
          <div>
            <h3 style={{ margin: "0 0 4px" }}>Context Strategy Manager</h3>
            <small className="if-muted">
              Konuşma geçmişinin bağlam penceresine nasıl seçileceğini belirler.
            </small>
          </div>
          <div>
            <label style={{ display: "block", fontSize: 12.5, marginBottom: 4 }}>Bağlam topolojisi</label>
            <select
              className="if-select"
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as ContextStrategy)}
            >
              {VALID_STRATEGIES.map((s) => (
                <option key={s} value={s}>
                  {STRATEGY_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <div className="if-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
              <label>Sliding Window tur sayısı</label>
              <strong className="mono">{windowTurns}</strong>
            </div>
            <input
              type="range"
              min={1}
              max={20}
              value={windowTurns}
              style={{ width: "100%" }}
              onChange={(e) => setWindowTurns(Number(e.target.value))}
            />
          </div>
          <button
            type="button"
            className="if-btn if-btn-primary"
            disabled={saving}
            onClick={() =>
              void applyPatch(
                { context_strategy: strategy, sliding_window_turns: windowTurns },
                `Bağlam topolojisi '${STRATEGY_LABELS[strategy]}' olarak uygulandı.`,
              )
            }
          >
            Stratejiyi uygula
          </button>

          {(analysis?.preview_summary_lines?.length ?? 0) > 0 && (
            <details>
              <summary style={{ cursor: "pointer", fontSize: 12.5, color: "var(--if-accent)" }}>
                Özet / ağaç düğümleri ({analysis!.preview_summary_lines.length})
              </summary>
              <pre className="if-code" style={{ marginTop: 8 }}>
                {analysis!.preview_summary_lines.join("\n")}
              </pre>
            </details>
          )}
        </div>

        <div className="if-panel if-stack">
          <div className="if-between">
            <div>
              <h3 style={{ margin: "0 0 4px" }}>Adaptive Context Compression</h3>
              <small className="if-muted">Doluluk eşiği aşıldığında kayıpsız kilitleri koruyarak sıkıştırır.</small>
            </div>
            {compStatus?.badge && <span className="if-pill if-pill-accent">{compStatus.badge}</span>}
          </div>

          <div>
            <label style={{ display: "block", fontSize: 12.5, marginBottom: 4 }}>Sıkıştırma düzeyi</label>
            <select
              className="if-select"
              value={compLevel}
              onChange={(e) => setCompLevel(e.target.value as CompressionLevel)}
            >
              {VALID_COMPRESSIONS.map((c) => (
                <option key={c} value={c}>
                  {COMPRESSION_LABELS[c]}
                </option>
              ))}
            </select>
            {compStatus?.autoTriggered && analysis && (
              <small className="if-muted" style={{ display: "block", marginTop: 4 }}>
                Doluluk %{analysis.fill_pct.toFixed(1)} ≥ %{analysis.compression_threshold_pct} olduğu için otomatik
                Extractive sıkıştırma etkin.
              </small>
            )}
          </div>

          <div>
            <div className="if-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
              <label>Otomatik sıkıştırma doluluk eşiği (%)</label>
              <strong className="mono">%{compThr}</strong>
            </div>
            <input
              type="range"
              min={30}
              max={95}
              step={5}
              value={compThr}
              style={{ width: "100%" }}
              onChange={(e) => setCompThr(Number(e.target.value))}
            />
          </div>

          <div className="if-row" style={{ gap: 14, fontSize: 12.5 }}>
            <label className="if-row" style={{ gap: 5, cursor: "pointer" }}>
              <input type="checkbox" checked={lockFormulas} onChange={(e) => setLockFormulas(e.target.checked)} />
              <span>Formüller (LaTeX, O(...))</span>
            </label>
            <label className="if-row" style={{ gap: 5, cursor: "pointer" }}>
              <input type="checkbox" checked={lockCode} onChange={(e) => setLockCode(e.target.checked)} />
              <span>Kod blokları</span>
            </label>
            <label className="if-row" style={{ gap: 5, cursor: "pointer" }}>
              <input type="checkbox" checked={lockPinned} onChange={(e) => setLockPinned(e.target.checked)} />
              <span>Sabitlenen mesajlar</span>
            </label>
          </div>

          <button
            type="button"
            className="if-btn if-btn-primary"
            disabled={saving}
            onClick={() =>
              void applyPatch(
                {
                  compression_level: compLevel,
                  compression_threshold_pct: compThr,
                  lock_formulas: lockFormulas,
                  lock_code: lockCode,
                  lock_pinned: lockPinned,
                },
                "Sıkıştırma ve kayıpsız koruma kilitleri güncellendi.",
              )
            }
          >
            Sıkıştırma ayarlarını uygula
          </button>
        </div>
      </div>

      {/* 3) 4-Lane Adaptive Budget Allocation */}
      <div className="if-panel if-stack">
        <div className="if-between">
          <h3 style={{ margin: 0 }}>4 Şeritli Bütçe Dağılımı</h3>
          <button type="button" className="if-btn if-btn-sm" onClick={() => setPage("P08")}>
            Bütçe modunu ve sınırları düzenle (P08)
          </button>
        </div>
        <Budget4LaneBar budget={analysis?.budget} />
      </div>

      {/* 4) Context Fidelity Guard */}
      <div className="if-panel if-stack">
        <h3 style={{ margin: 0 }}>Context Fidelity Guard (Sadakat Kalkanı)</h3>
        <FidelityMeter fidelity={fidelity} />
        {droppedItems.length > 0 && (
          <div className="if-alert-danger">
            Dikkat: {droppedItems.length} kritik formül/kod/kısıt öğesi bağlam penceresi dışına düştü. Prompt'a
            kayıpsız geri eklemek için <strong>+Ekle / Geri Ekle</strong> düğmesini kullanın.
          </div>
        )}
        {fidItems.length > 0 && (
          <div className="if-stack" style={{ gap: 6 }}>
            {fidItems.map((item, idx) => {
              const isInj = item.injected || injectedTerms.includes(item.term);
              return (
                <div
                  key={`${item.term}-${idx}`}
                  className={item.in_context || isInj ? "if-panel-soft if-between" : "if-alert-danger if-between"}
                  style={{ padding: "8px 12px" }}
                >
                  <div className="if-row" style={{ gap: 8 }}>
                    <span className="if-pill">{FIDELITY_KIND_LABELS[item.kind] ?? item.kind}</span>
                    <span className="if-fid-chip">{item.term}</span>
                    <span className={isInj || item.in_context ? "if-fid-ok" : "if-fid-drop"}>
                      {isInj ? "Kalkan aktif" : item.in_context ? "Bağlamda" : "Pencere dışı"}
                    </span>
                  </div>
                  {isInj ? (
                    <button
                      type="button"
                      className="if-btn if-btn-xs"
                      onClick={() => void injectTerm(item.term, "remove")}
                    >
                      Kaldır
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`if-btn if-btn-xs ${!item.in_context ? "if-btn-primary" : ""}`}
                      onClick={() => void injectTerm(item.term, "add")}
                    >
                      {!item.in_context ? "+Ekle / Geri Ekle" : "+Ekle"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {extraInjected.map((term) => (
          <div key={term} className="if-panel-soft if-between" style={{ padding: "8px 12px" }}>
            <div className="if-row">
              <span className="if-fid-ok">Kalkan aktif</span>
              <span className="if-fid-chip">{term}</span>
            </div>
            <button type="button" className="if-btn if-btn-xs" onClick={() => void injectTerm(term, "remove")}>
              Kaldır
            </button>
          </div>
        ))}
      </div>

      {/* 5) Message Audit Table */}
      <div className="if-panel if-stack">
        <div className="if-between">
          <div>
            <h3 style={{ margin: 0 }}>Bağlam Denetim Tablosu (Message Audit)</h3>
            <small className="if-muted">
              Toplam {analysis?.audit_rows.length ?? 0} mesaj · Sabitlenen mesajlar tüm topolojilerde çıpa olarak
              korunur.
            </small>
          </div>
        </div>

        {!analysis?.audit_rows.length ? (
          <small className="if-muted">Denetlenecek konuşma mesajı henüz yok.</small>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="if-table">
              <thead>
                <tr>
                  <th>Tur / Rol</th>
                  <th>Önizleme</th>
                  <th>Token / Ağırlık</th>
                  <th>Durum</th>
                  <th>Gerekçe</th>
                  <th>Çıpa</th>
                </tr>
              </thead>
              <tbody>
                {analysis.audit_rows.map((row) => (
                  <tr
                    key={row.message_id}
                    style={{
                      background: selectedRow?.message_id === row.message_id ? "var(--if-accent-bg)" : undefined,
                    }}
                  >
                    <td className="mono" style={{ whiteSpace: "nowrap" }}>
                      <strong>T{row.turn_index}</strong> · {row.role === "user" ? "SEN" : "ASİSTAN"}{" "}
                      {row.pinned && <span className="if-pin-pill">Sabitli</span>}
                    </td>
                    <td style={{ maxWidth: 340, wordBreak: "break-word" }}>{row.preview}</td>
                    <td className="mono" style={{ whiteSpace: "nowrap" }}>
                      <strong>{row.tokens}</strong> tok · w={row.weight.toFixed(2)}
                    </td>
                    <td>
                      {row.compressed ? (
                        <span className="if-tag-comp">Sıkıştırıldı</span>
                      ) : row.included ? (
                        <span className="if-tag-in">Dahil</span>
                      ) : (
                        <span className="if-tag-out">Elendi</span>
                      )}
                    </td>
                    <td className="if-muted">{row.reason}</td>
                    <td>
                      <button
                        type="button"
                        className={`if-btn if-btn-xs ${row.pinned ? "if-btn-primary" : ""}`}
                        onClick={() => void togglePin(row.message_id, !row.pinned)}
                      >
                        {row.pinned ? "Sabiti kaldır" : "Sabitle"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 6) Context Snapshot & Intent Confidence */}
      {snap && (
        <div className="if-grid-2">
          <div className="if-panel if-stack">
            <div>
              <h3 style={{ margin: "0 0 2px" }}>Context Snapshot</h3>
              <small className="if-muted">
                {snapData.source_message_ids?.length ?? 0} kaynak mesaj · hash {shortHash(snap.hash)}
              </small>
            </div>
            <pre className="if-code">{snapshotLines.length > 0 ? snapshotLines.join("\n") : "-"}</pre>
          </div>

          <div className="if-panel if-stack">
            <div>
              <h3 style={{ margin: "0 0 2px" }}>Niyet güveni</h3>
              <small className="if-muted">
                Güven skoru:{" "}
                {typeof predData.confidence === "number" ? predData.confidence.toFixed(2) : "-"} · Aktif eşik:{" "}
                {config ? config.intent_threshold.toFixed(2) : "-"} · Kaynak: {dash(predData.source)}
              </small>
            </div>
            <div className="if-bar">
              <i style={{ width: `${Math.max(0, Math.min(100, (predData.confidence ?? 0) * 100))}%` }} />
            </div>
            <button type="button" className="if-btn if-btn-sm" onClick={() => setPage("P08")}>
              Bağlam ve eşik ayarlarını düzenle
            </button>
            {predData.features && (
              <details>
                <summary style={{ cursor: "pointer", fontSize: 12.5, color: "var(--if-accent)" }}>
                  Niyet özellikleri (JSON)
                </summary>
                <pre className="if-code" style={{ marginTop: 8 }}>
                  {JSON.stringify(predData.features, null, 2)}
                </pre>
              </details>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
