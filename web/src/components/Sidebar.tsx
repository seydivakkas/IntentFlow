import React from "react";
import {
  Activity,
  Box,
  Brain,
  Cpu,
  FlaskConical,
  Layers,
  MessageSquare,
  Search,
  Settings,
  Sparkles,
} from "lucide-react";
import { useStudio, type PageId } from "../context/StudioContext";
import { backendMode, modelDisplayName } from "../lib/format";

const WORKSPACE_ITEMS: ReadonlyArray<{ id: PageId; label: string; icon: React.ReactNode }> = [
  { id: "P01", label: "Akıllı sohbet", icon: <MessageSquare size={15} /> },
  { id: "P02", label: "Bağlam ve niyet", icon: <Layers size={15} /> },
  { id: "P03", label: "Öneri laboratuvarı", icon: <Sparkles size={15} /> },
  { id: "P04", label: "Prompt laboratuvarı", icon: <FlaskConical size={15} /> },
  { id: "P05", label: "Davranışsal bellek", icon: <Brain size={15} /> },
];

const SYSTEM_ITEMS: ReadonlyArray<{ id: PageId; label: string; icon: React.ReactNode }> = [
  { id: "P06", label: "Sistem ve performans", icon: <Activity size={15} /> },
  { id: "P07", label: "Model yöneticisi", icon: <Cpu size={15} /> },
  { id: "P08", label: "Gelişmiş ayarlar", icon: <Settings size={15} /> },
];

export const Sidebar: React.FC = () => {
  const {
    page,
    setPage,
    apiOk,
    health,
    config,
    conversations,
    cid,
    setCid,
    conversationData,
    busy,
    setCmdOpen,
  } = useStudio();

  const convoConsent = Boolean(conversationData?.conversation?.consent);
  const modelUnloaded = apiOk && !config?.model_loaded;
  const mName = apiOk ? modelDisplayName(config, health) : "-";
  const provLbl = apiOk && config ? config.MODEL_PROVIDER.toUpperCase() : "-";
  const modeLbl = apiOk ? backendMode(config) : "-";
  const statusLbl = !apiOk
    ? "API erişilemiyor"
    : config?.model_loaded
      ? "Yüklü ve hazır"
      : (config?.model_error ?? "Model yüklü değil");

  return (
    <aside className="if-sidebar" aria-label="Kenar çubuğu">
      <div className="if-brand">
        <div className="if-brand-mark" aria-hidden="true">
          <Box size={18} />
        </div>
        <div>
          <div className="if-brand-title">IntentFlow</div>
          <div className="if-brand-sub">REACT · NODE.JS STUDIO</div>
        </div>
      </div>

      <button
        type="button"
        className="if-btn if-between"
        aria-label="Hızlı komut penceresini aç (Ctrl+K)"
        onClick={() => setCmdOpen(true)}
      >
        <span className="if-row" style={{ gap: 6 }}>
          <Search size={14} aria-hidden="true" />
          <span>Hızlı komut...</span>
        </span>
        <kbd className="mono" style={{ fontSize: "0.75rem" }}>
          Ctrl+K
        </kbd>
      </button>

      <nav aria-label="Ana gezinme menüsü" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="if-nav-section">Workspace</div>
        {WORKSPACE_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={page === item.id ? "page" : undefined}
            className={`if-nav-btn ${page === item.id ? "active" : ""}`}
            onClick={() => setPage(item.id)}
          >
            <span className="if-nav-left">
              <span aria-hidden="true" style={{ display: "inline-flex" }}>
                {item.icon}
              </span>
              <span>{item.label}</span>
            </span>
            <span>
              {item.id === "P05" && convoConsent && <span className="if-nav-badge">Açık</span>}
              <span className="if-nav-code">{item.id}</span>
            </span>
          </button>
        ))}

        <div className="if-nav-section">System</div>
        {SYSTEM_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={page === item.id ? "page" : undefined}
            className={`if-nav-btn ${page === item.id ? "active" : ""}`}
            onClick={() => setPage(item.id)}
          >
            <span className="if-nav-left">
              <span aria-hidden="true" style={{ display: "inline-flex" }}>
                {item.icon}
              </span>
              <span>{item.label}</span>
            </span>
            <span>
              {item.id === "P07" && modelUnloaded && <span className="if-nav-dot" title="Model yüklü değil" />}
              <span className="if-nav-code">{item.id}</span>
            </span>
          </button>
        ))}
      </nav>

      {conversations.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <label className="if-nav-section" htmlFor="sidebar-conv-select" style={{ display: "block", marginBottom: 4 }}>
            Konuşma ({conversations.length})
          </label>
          <select
            id="sidebar-conv-select"
            className="if-select"
            value={cid ?? ""}
            disabled={busy}
            onChange={(e) => setCid(e.target.value || null)}
          >
            {conversations.map((c) => {
              const ts = c.created_at.slice(0, 16).replace("T", " ");
              return (
                <option key={c.id} value={c.id}>
                  {ts ? `${ts} · ${c.id.slice(0, 8)}` : c.id.slice(0, 8)}
                </option>
              );
            })}
          </select>
        </div>
      )}

      <div style={{ marginTop: "auto", paddingTop: 10 }} className="if-stack">
        <div className="if-panel-soft">
          <small className="if-muted" style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.08em" }}>
            SEÇİLİ PROFİL
          </small>
          <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2, wordBreak: "break-word" }}>{mName}</div>
          <small className="if-muted">
            {provLbl} · {modeLbl} · {statusLbl}
          </small>
        </div>
        <button type="button" className="if-btn if-btn-sm if-btn-block" onClick={() => setPage("P07")}>
          Model yöneticisine git
        </button>
        <small className="if-muted" style={{ textAlign: "center", fontSize: 11 }}>
          React · Three.js · Node.js · SQLite
        </small>
      </div>
    </aside>
  );
};
