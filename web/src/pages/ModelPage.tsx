import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { ModelsRegistryResponse } from "@shared/types";
import { useStudio } from "../context/StudioContext";
import { api, LocalApiError } from "../lib/api";
import { backendMode, dash, formatBytes, modelDisplayName } from "../lib/format";

export const ModelPage: React.FC = () => {
  const { apiOk, apiError, health, config, refreshAll, showToast } = useStudio();
  const [registry, setRegistry] = useState<ModelsRegistryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [modelPath, setModelPath] = useState("");
  const [selectedBackend, setSelectedBackend] = useState<"CPU" | "CUDA">("CPU");
  const [threads, setThreads] = useState(6);
  const [gpuLayers, setGpuLayers] = useState(0);

  const loadModels = useCallback(async () => {
    setLoading(true);
    try {
      const reg = await api.models();
      setRegistry(reg);
    } catch (err) {
      showToast(`Model listesi alınamadı: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (apiOk) void loadModels();
  }, [apiOk, loadModels]);

  useEffect(() => {
    if (!config) return;
    setModelPath(config.MODEL_PATH);
    const mode = backendMode(config) === "CUDA" ? "CUDA" : "CPU";
    setSelectedBackend(mode);
    setThreads(config.N_THREADS);
    setGpuLayers(config.N_GPU_LAYERS);
  }, [config?.config_hash]);

  if (!apiOk || !config) {
    return <div className="if-alert-danger">Yerel API erişilemiyor: {dash(apiError)}</div>;
  }

  const runtime = health?.runtime;
  const loadMetrics = runtime?.load_metrics;
  const mName = modelDisplayName(config, health);
  const fileSize = formatBytes(runtime?.model_file_bytes);
  const activePath = dash(runtime?.active_model_path ?? config.MODEL_PATH);
  const loadedState = config.model_loaded
    ? (config.MODEL_PROVIDER === "ollama" ? "Yerel kayıt doğrulandı; yerleşim Sistem ekranında" : "Yüklü ve hazır")
    : `Yüklü değil (${dash(config.model_error)})`;

  const applyModelPatch = async (patch: Record<string, unknown>, okMsg: string) => {
    setLoading(true);
    try {
      const res = await api.updateConfig(patch);
      await refreshAll();
      await loadModels();
      if (res.model_reloaded) {
        showToast(okMsg);
      } else if (res.reload_error) {
        showToast(`Kaydedildi; model durumu: ${res.reload_error}`);
      } else {
        showToast(okMsg);
      }
    } catch (err) {
      showToast(`Yapılandırma reddedildi: ${err instanceof LocalApiError ? err.code : "HATA"}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="if-stack">
      <div className="if-panel active-model">
        <div className="if-between">
          <small className="if-muted" style={{ fontWeight: 700, letterSpacing: "0.08em" }}>
            AKTİF MODEL PROFİLİ
          </small>
          <span className="if-pill if-pill-accent">
            {config.MODEL_PROVIDER.toUpperCase()} · {fileSize}
          </span>
        </div>
        <h2 style={{ margin: "6px 0 4px" }}>{mName}</h2>
        <small className="if-muted mono">
          {activePath} · {loadedState}
        </small>
      </div>

      {/* Ollama Local Models */}
      <div className="if-between">
        <h3 style={{ margin: 0 }}>Yerel Ollama modelleri (127.0.0.1:11434)</h3>
        <button type="button" className="if-btn if-btn-sm" disabled={loading} onClick={() => void loadModels()}>
          <RefreshCw size={13} />
          <span>Modelleri yenile</span>
        </button>
      </div>

      {!registry ? (
        <div className="if-panel">
          <small className="if-muted">Yerel modeller taranıyor...</small>
        </div>
      ) : !registry.ollama_available ? (
        <div className="if-panel">
          <small className="if-muted">
            Yerel Ollama servisi (<code>127.0.0.1:11434</code>) şu an erişilemiyor. Ollama açıksa "Modelleri yenile"ye
            basın.
          </small>
        </div>
      ) : registry.ollama.length === 0 ? (
        <div className="if-panel">
          <small className="if-muted">Yerel Ollama'da indirilmiş model bulunamadı.</small>
        </div>
      ) : (
        <div className="if-grid-2">
          {registry.ollama.map((item) => {
            const meta = [item.parameter_size, item.quantization_level, formatBytes(item.size_bytes)]
              .filter((p) => p && p !== "-")
              .join(" · ");
            return (
              <div key={item.name} className={`if-panel if-stack ${item.active ? "active-model" : ""}`} style={{ gap: 8 }}>
                <div className="if-between">
                  <span className="if-pill if-pill-accent">{meta || "OLLAMA"}</span>
                  {item.active && <span className="if-top-pill">Aktif</span>}
                </div>
                <strong style={{ fontSize: 16 }}>{item.name}</strong>
                <small className="if-muted">
                  Aile: {dash(item.family)} · Güncelleme: {dash(item.modified_at)}
                </small>
                <button
                  type="button"
                  className={`if-btn if-btn-sm ${item.active ? "if-btn-primary" : ""}`}
                  disabled={item.active || loading}
                  onClick={() =>
                    void applyModelPatch(
                      { MODEL_PROVIDER: "ollama", OLLAMA_MODEL: item.name },
                      `Aktif model değiştirildi: ${item.name}`,
                    )
                  }
                >
                  {item.active ? "Aktif model" : "Bu modeli seç ve yükle"}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Local GGUF Scanner */}
      <h3 style={{ margin: "6px 0 0" }}>Diskteki yerel GGUF modelleri (models/)</h3>
      {!registry || registry.gguf.length === 0 ? (
        <div className="if-panel">
          <small className="if-muted">
            <code>models/</code> klasöründe yerel <code>.gguf</code> dosyası yok. Doğrudan yerel GGUF dosyası
            eklerseniz yenileyerek görebilirsiniz.
          </small>
        </div>
      ) : (
        <div className="if-grid-2">
          {registry.gguf.map((item) => (
            <div key={item.path} className={`if-panel if-stack ${item.active ? "active-model" : ""}`} style={{ gap: 8 }}>
              <span className="if-pill if-pill-accent" style={{ alignSelf: "flex-start" }}>
                GGUF · {formatBytes(item.size_bytes)}
              </span>
              <strong>{item.name}</strong>
              <small className="if-muted mono">
                {item.path} · {dash(item.modified_at)}
              </small>
              <button
                type="button"
                className={`if-btn if-btn-sm ${item.active ? "if-btn-primary" : ""}`}
                disabled={item.active || loading}
                onClick={() =>
                  void applyModelPatch(
                    { MODEL_PROVIDER: "gguf", MODEL_PATH: item.path },
                    `GGUF seçildi: ${item.name}`,
                  )
                }
              >
                {item.active ? "Aktif GGUF" : "Bu GGUF modelini kullan"}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Runtime & Custom GGUF Settings */}
      <div className="if-panel if-stack">
        <h3 style={{ margin: 0 }}>Çalışma zamanı ve özel GGUF yapılandırması</h3>
        <div>
          <label style={{ display: "block", fontSize: 12.5, marginBottom: 4 }}>
            Yerel GGUF dosya yolu (<code>models/.../*.gguf</code>)
          </label>
          <input
            className="if-input mono"
            value={modelPath}
            onChange={(e) => setModelPath(e.target.value)}
          />
        </div>

        <div className="if-grid-2">
          <div>
            <label style={{ display: "block", fontSize: 12.5, marginBottom: 4 }}>Inference backend</label>
            <select
              className="if-select"
              value={selectedBackend}
              onChange={(e) => {
                const mode = e.target.value as "CPU" | "CUDA";
                setSelectedBackend(mode);
                if (mode === "CPU") setGpuLayers(0);
                else if (gpuLayers === 0) setGpuLayers(-1);
              }}
            >
              <option value="CPU">CPU</option>
              <option value="CUDA">CUDA</option>
            </select>
          </div>
          <div>
            <div className="if-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
              <label>CPU iş parçacığı (N_THREADS)</label>
              <strong className="mono">{threads}</strong>
            </div>
            <input
              type="range"
              min={1}
              max={32}
              value={threads}
              style={{ width: "100%" }}
              onChange={(e) => setThreads(Number(e.target.value))}
            />
          </div>
        </div>

        {selectedBackend === "CPU" ? (
          <small className="if-muted">CPU modunda GPU katman sayısı 0 olarak uygulanır.</small>
        ) : (
          <div>
            <div className="if-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
              <label>GPU katmanları (N_GPU_LAYERS · -1: Ollama otomatik)</label>
              <strong className="mono">{gpuLayers}</strong>
            </div>
            <input
              type="range"
              min={-1}
              max={64}
              value={Math.max(-1, Math.min(64, gpuLayers))}
              style={{ width: "100%" }}
              onChange={(e) => setGpuLayers(Number(e.target.value))}
            />
          </div>
        )}

        <div className="if-grid-2">
          <button
            type="button"
            className="if-btn if-btn-primary"
            disabled={loading}
            onClick={() =>
              void applyModelPatch(
                { N_THREADS: threads, N_GPU_LAYERS: selectedBackend === "CPU" ? 0 : gpuLayers },
                "Çalışma zamanı ayarları uygulandı.",
              )
            }
          >
            Backend / thread ayarını uygula
          </button>
          <button
            type="button"
            className="if-btn"
            disabled={loading}
            onClick={() =>
              void applyModelPatch(
                {
                  MODEL_PROVIDER: "gguf",
                  MODEL_PATH: modelPath.trim(),
                  N_THREADS: threads,
                  N_GPU_LAYERS: selectedBackend === "CPU" ? 0 : gpuLayers,
                },
                "Özel GGUF yolu kaydedildi.",
              )
            }
          >
            Özel GGUF yolunu yükle
          </button>
        </div>
      </div>

      {loadMetrics && Object.keys(loadMetrics).length > 0 && (
        <div className="if-panel">
          <h3 style={{ margin: "0 0 8px" }}>Yüklü model ayrıntıları</h3>
          <div className="if-line-row">
            <span className="if-muted">Sağlayıcı</span>
            <strong>{dash(loadMetrics.provider ?? config.MODEL_PROVIDER)}</strong>
          </div>
          <div className="if-line-row">
            <span className="if-muted">Mimari</span>
            <strong>{dash(loadMetrics.model_architecture)}</strong>
          </div>
          <div className="if-line-row">
            <span className="if-muted">Parametre</span>
            <strong>{dash(loadMetrics.parameter_size)}</strong>
          </div>
          <div className="if-line-row">
            <span className="if-muted">Quantization</span>
            <strong>{dash(loadMetrics.quantization_level)}</strong>
          </div>
          <div className="if-line-row">
            <span className="if-muted">Soğuk başlangıç</span>
            <strong>{loadMetrics.cold_start_ms != null ? `${loadMetrics.cold_start_ms.toFixed(1)} ms` : "-"}</strong>
          </div>
        </div>
      )}
    </div>
  );
};
