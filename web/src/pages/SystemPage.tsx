import React from "react";
import { PipelineCore3D } from "../components/three/PipelineCore3D";
import { useStudio } from "../context/StudioContext";
import { backendMode, dash, findPrediction, findSnapshot, formatBytes, mib, modelDisplayName } from "../lib/format";

export const SystemPage: React.FC = () => {
  const { apiOk, health, config, analysis, conversationData, exportData, resolvedTheme, enable3D, busy } = useStudio();
  const runtime = health?.runtime;
  const loadMetrics = runtime?.load_metrics;
  const snap = findSnapshot(exportData, conversationData?.latest?.turn_id);
  const pred = findPrediction(exportData, snap?.id);
  const activeIntent = pred?.data?.next_intent ?? pred?.data?.current ?? null;

  const ngl = config?.N_GPU_LAYERS;
  const gpuLabel = ngl === undefined || ngl === null ? "-" : ngl === -1 ? "Tümü (-1)" : String(ngl);
  const mName = apiOk ? modelDisplayName(config, health) : "-";

  let llmStatus = "-";
  let sqlStatus = "-";
  let netStatus = "-";

  if (apiOk && runtime) {
    const prov = runtime.provider.toUpperCase();
    if (runtime.model_loaded) {
      llmStatus = `${mName} (${prov}) · Yüklü (${formatBytes(runtime.model_file_bytes)})`;
    } else {
      const fileNote = runtime.model_file_exists
        ? `dosya mevcut (${formatBytes(runtime.model_file_bytes)})`
        : "dosya diskte yok";
      llmStatus = `${mName} (${prov}) · Yüklü değil (${dash(runtime.model_error)}) · ${fileNote}`;
    }
    sqlStatus = `${runtime.conversation_count} konuşma · ${runtime.turn_count} tur`;
    netStatus = `${runtime.blocked_network_attempts} engellenen dış ağ girişimi`;
  }

  const p95 = runtime?.p95_latency_ms ?? null;
  const tps = runtime?.avg_tokens_per_second ?? null;
  const cold = loadMetrics?.cold_start_ms ?? null;
  const runs = apiOk ? (runtime?.run_count ?? null) : null;

  const nCtx = config?.N_CTX ?? 0;
  const ctxPct = nCtx > 0 && config ? (config.MAX_CONTEXT_TOKENS / nCtx) * 100 : 0;
  const respPct = nCtx > 0 && config ? (config.MAX_RESPONSE_TOKENS / nCtx) * 100 : 0;

  return (
    <div className="if-stack">
      <PipelineCore3D
        enabled={enable3D}
        height={280}
        busy={busy}
        modelName={mName}
        modelLoaded={Boolean(config?.model_loaded)}
        fidelity={analysis?.fidelity ?? null}
        budget={analysis?.budget ?? null}
        suggestions={conversationData?.latest?.suggestions ?? []}
        activeIntent={activeIntent}
        turnCount={runtime?.turn_count}
        theme={resolvedTheme}
      />

      <div className="if-tiles">
        <div className="if-tile">
          <div className="if-tile-label">Backend</div>
          <div className="if-tile-val">{apiOk ? backendMode(config) : "-"}</div>
          <div className="if-tile-sub">Aktif yapılandırma</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Context</div>
          <div className="if-tile-val">{apiOk && config ? config.N_CTX : "-"}</div>
          <div className="if-tile-sub">Kapasite (N_CTX)</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">GPU katmanı</div>
          <div className="if-tile-val">{apiOk ? gpuLabel : "-"}</div>
          <div className="if-tile-sub">Aktif yapılandırma</div>
        </div>
      </div>

      <div className="if-panel">
        <h3 style={{ margin: "0 0 8px" }}>Servis Durumu</h3>
        <div className="if-line-row">
          <span className="if-muted">Yerel LLM</span>
          <strong>{llmStatus}</strong>
        </div>
        <div className="if-line-row">
          <span className="if-muted">Node.js API</span>
          <strong>{apiOk ? (runtime?.server_runtime ?? "Hazır") : "Erişilemiyor"}</strong>
        </div>
        <div className="if-line-row">
          <span className="if-muted">SQLite (WAL)</span>
          <strong>{sqlStatus}</strong>
        </div>
        <div className="if-line-row">
          <span className="if-muted">React + Three.js Studio</span>
          <strong>Çalışıyor</strong>
        </div>
        <div className="if-line-row">
          <span className="if-muted">Node.js ağ koruması</span>
          <strong>{netStatus}</strong>
        </div>
      </div>

      <div className="if-tiles">
        <div className="if-tile">
          <div className="if-tile-label">P95 gecikme</div>
          <div className="if-tile-val">{p95 !== null ? `${p95.toFixed(1)} ms` : "-"}</div>
          <div className="if-tile-sub">{p95 !== null ? "Gerçek model_runs" : "Ölçüm yok"}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Peak VRAM</div>
          <div className="if-tile-val">{mib(runtime?.peak_vram_bytes)}</div>
          <div className="if-tile-sub">{runtime?.peak_vram_bytes != null ? "Örneklenmiş" : "Ölçüm yok"}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Ort. Token/sn</div>
          <div className="if-tile-val">{tps !== null ? tps.toFixed(2) : "-"}</div>
          <div className="if-tile-sub">{tps !== null ? "Uçtan uca" : "Ölçüm yok"}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Peak RAM</div>
          <div className="if-tile-val">{mib(runtime?.peak_rss_bytes)}</div>
          <div className="if-tile-sub">{runtime?.peak_rss_bytes != null ? "Örneklenmiş" : "Ölçüm yok"}</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Model çalıştırma</div>
          <div className="if-tile-val">{runs !== null ? runs : "-"}</div>
          <div className="if-tile-sub">Toplam kayıtlı çağrı</div>
        </div>
        <div className="if-tile">
          <div className="if-tile-label">Soğuk başlangıç</div>
          <div className="if-tile-val">{cold !== null ? `${cold.toFixed(1)} ms` : "-"}</div>
          <div className="if-tile-sub">{cold !== null ? "Model yükleme" : "Ölçüm yok"}</div>
        </div>
      </div>

      <div className="if-panel if-stack">
        <h3 style={{ margin: 0 }}>Kaynak Bütçesi</h3>
        {apiOk && config ? (
          <>
            <div className="if-4lane-bar">
              <div
                style={{ width: `${Math.min(100, ctxPct)}%`, background: "var(--if-crel)" }}
                title={`Girdi bağlamı: ${config.MAX_CONTEXT_TOKENS}`}
              />
              <div
                style={{ width: `${Math.min(100, respPct)}%`, background: "var(--if-clrn)" }}
                title={`Maks. yanıt: ${config.MAX_RESPONSE_TOKENS}`}
              />
            </div>
            <div className="if-row" style={{ fontSize: 12 }}>
              <span className="if-muted">
                Girdi bağlamı: <strong className="mono">{config.MAX_CONTEXT_TOKENS}</strong>
              </span>
              <span className="if-muted">
                Maks. yanıt: <strong className="mono">{config.MAX_RESPONSE_TOKENS}</strong>
              </span>
              <span className="if-muted">
                Toplam N_CTX: <strong className="mono">{config.N_CTX}</strong>
              </span>
            </div>
            <div className="if-line-row">
              <span className="if-muted">TARGET_P95_MS</span>
              <strong className="mono">{config.TARGET_P95_MS} ms</strong>
            </div>
            <div className="if-line-row">
              <span className="if-muted">MAX_RSS_MIB</span>
              <strong className="mono">{config.MAX_RSS_MIB} MiB</strong>
            </div>
            <div className="if-line-row">
              <span className="if-muted">MAX_VRAM_MIB</span>
              <strong className="mono">{config.MAX_VRAM_MIB} MiB</strong>
            </div>
          </>
        ) : (
          <span className="if-muted">-</span>
        )}
      </div>
    </div>
  );
};
