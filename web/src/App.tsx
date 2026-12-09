import React, { useEffect, useRef } from "react";
import { Box, Monitor, Moon, Search, Sun } from "lucide-react";
import { AccessibilityPanel } from "./components/AccessibilityPanel";
import { CommandPalette } from "./components/CommandPalette";
import { Sidebar } from "./components/Sidebar";
import { StudioProvider, useStudio, type PageId, type ThemePref } from "./context/StudioContext";
import { ChatPage } from "./pages/ChatPage";
import { ContextPage } from "./pages/ContextPage";
import { MemoryPage } from "./pages/MemoryPage";
import { ModelPage } from "./pages/ModelPage";
import { PromptPage } from "./pages/PromptPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SuggestionsPage } from "./pages/SuggestionsPage";
import { SystemPage } from "./pages/SystemPage";

const PAGE_META: Record<PageId, { kicker: string; title: string }> = {
  P01: { kicker: "P01 · WORKSPACE", title: "Akıllı sohbet" },
  P02: { kicker: "P02 · M01 / M02", title: "Bağlam ve niyet analizi" },
  P03: { kicker: "P03 · M03 / M04", title: "Öneri ve sıralama laboratuvarı" },
  P04: { kicker: "P04 · M05", title: "Prompt genişletme laboratuvarı" },
  P05: { kicker: "P05 · M06", title: "Davranışsal bellek" },
  P06: { kicker: "P06 · RUNTIME", title: "Sistem ve performans" },
  P07: { kicker: "P07 · MODEL REGISTRY", title: "Yerel model yöneticisi" },
  P08: { kicker: "P08 · CONFIGURATION", title: "Gelişmiş ayarlar" },
};

const StudioShell: React.FC = () => {
  const {
    page,
    setPage,
    conversations,
    cid,
    setCid,
    busy,
    setCmdOpen,
    themePref,
    setThemePref,
    enable3D,
    setEnable3D,
    reducedMotion,
    toast,
  } = useStudio();
  const meta = PAGE_META[page];
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [page]);

  const renderPage = () => {
    switch (page) {
      case "P01":
        return <ChatPage />;
      case "P02":
        return <ContextPage />;
      case "P03":
        return <SuggestionsPage />;
      case "P04":
        return <PromptPage />;
      case "P05":
        return <MemoryPage />;
      case "P06":
        return <SystemPage />;
      case "P07":
        return <ModelPage />;
      case "P08":
        return <SettingsPage />;
    }
  };

  return (
    <div className="if-shell">
      <a href="#main-content" className="if-skip-link">
        Ana içeriğe atla
      </a>
      <Sidebar />

      <div className="if-main-wrap">
        <header className="if-topbar">
          <div>
            <div style={{ fontSize: "0.75rem", fontWeight: 700, letterSpacing: "0.06em", color: "var(--if-accent)" }}>
              {meta.kicker}
            </div>
            <h1 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 750, letterSpacing: "-0.02em" }}>{meta.title}</h1>
          </div>

          <div className="if-row" style={{ gap: 8 }}>
            {/* Quick Mobile Nav (visible <= 1020px via .if-mobile-nav) */}
            <div className="if-mobile-nav">
              <select
                aria-label="Sayfa seç"
                className="if-select"
                style={{ width: "auto", padding: "5px 8px", fontSize: 12.5 }}
                value={page}
                onChange={(e) => setPage(e.target.value as PageId)}
              >
                {(Object.keys(PAGE_META) as PageId[]).map((id) => (
                  <option key={id} value={id}>
                    {id} · {PAGE_META[id].title}
                  </option>
                ))}
              </select>
              {conversations.length > 0 && (
                <select
                  aria-label="Konuşma seç"
                  className="if-select"
                  style={{ width: "auto", maxWidth: 150, padding: "5px 8px", fontSize: 12.5 }}
                  value={cid ?? ""}
                  disabled={busy}
                  onChange={(e) => setCid(e.target.value || null)}
                >
                  {conversations.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.created_at.slice(5, 16).replace("T", " ")} · {c.id.slice(0, 6)}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="if-btn if-btn-sm"
                onClick={() => setCmdOpen(true)}
                title="Hızlı komut (Ctrl+K)"
                aria-label="Hızlı komut"
              >
                <Search size={13} />
              </button>
            </div>

            <AccessibilityPanel />

            <button
              type="button"
              className="if-btn if-btn-sm"
              aria-pressed={enable3D}
              disabled={reducedMotion}
              onClick={() => setEnable3D(!enable3D)}
              title={reducedMotion ? "Hareketi Azalt açıkken 3D kapalıdır" : "3D WebGL Sahnesini aç/kapat"}
            >
              <Box size={14} aria-hidden="true" />
              <span>3D: {enable3D ? "Açık" : "2D"}</span>
            </button>

            <div className="if-segmented" role="group" aria-label="Tema seçici">
              {(
                [
                  ["light", "Açık", <Sun size={13} key="l" aria-hidden="true" />],
                  ["dark", "Koyu", <Moon size={13} key="d" aria-hidden="true" />],
                  ["auto", "Sistem", <Monitor size={13} key="a" aria-hidden="true" />],
                ] as ReadonlyArray<[ThemePref, string, React.ReactNode]>
              ).map(([pref, lbl, icon]) => (
                <button
                  key={pref}
                  type="button"
                  aria-pressed={themePref === pref}
                  className={`if-seg-btn ${themePref === pref ? "active" : ""}`}
                  onClick={() => setThemePref(pref)}
                  style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                >
                  {icon}
                  <span>{lbl}</span>
                </button>
              ))}
            </div>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} ref={mainRef} className="if-content">
          {renderPage()}
          <footer
            className="if-muted"
            style={{
              marginTop: 28,
              paddingTop: 14,
              paddingBottom: 28,
              borderTop: "1px solid var(--if-border)",
              fontSize: "0.75rem",
              display: "flex",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <span>IntentFlow (ACPQE-2B) · Tamamen yerel &amp; çevrimdışı · Loopback 127.0.0.1</span>
            <span>React 19 · Three.js / R3F · Node.js Fastify · SQLite WAL</span>
          </footer>
        </main>
      </div>

      <CommandPalette />

      {toast && (
        <div className="if-toast" role="status" aria-live="polite">
          <span style={{ color: "var(--if-accent)" }} aria-hidden="true">
            ●
          </span>
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
};

export const App: React.FC = () => (
  <StudioProvider>
    <StudioShell />
  </StudioProvider>
);

export default App;
