import React from "react";
import * as Popover from "@radix-ui/react-popover";
import * as Switch from "@radix-ui/react-switch";
import { Accessibility, Monitor, Moon, Sun, X } from "lucide-react";
import { useStudio, type FontScale, type ThemePref } from "../context/StudioContext";

/**
 * Single clean Accessibility Panel implementing DESIGN.md Section 6
 * backed by @radix-ui/react-popover + @radix-ui/react-switch:
 * 1. Font Size (100% / 115% / 130%)
 * 2. High Contrast Mode (data-contrast="high", 2px borders, WCAG AAA)
 * 3. Theme (Light / Dark / System)
 * 4. Reduce Motion (prefers-reduced-motion + manual switch)
 */
export const AccessibilityPanel: React.FC = () => {
  const {
    a11yOpen,
    setA11yOpen,
    fontScale,
    setFontScale,
    highContrast,
    setHighContrast,
    themePref,
    setThemePref,
    reducedMotion,
    setReducedMotion,
    showToast,
  } = useStudio();

  const activeCount = (fontScale !== "100" ? 1 : 0) + (highContrast ? 1 : 0) + (reducedMotion ? 1 : 0);

  return (
    <Popover.Root open={a11yOpen} onOpenChange={setA11yOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="if-btn if-btn-sm"
          aria-label="Erişilebilirlik ayarları (Alt+A)"
        >
          <Accessibility size={15} aria-hidden="true" />
          <span>Erişilebilirlik{activeCount > 0 ? ` (${activeCount})` : ""}</span>
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          id="a11y-settings-panel"
          side="bottom"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-label="Erişilebilirlik ayarları"
          className="if-a11y-popover"
        >
          <div className="if-between">
            <h2 style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}>Erişilebilirlik</h2>
            <Popover.Close asChild>
              <button
                type="button"
                className="if-btn if-btn-xs"
                aria-label="Erişilebilirlik panelini kapat"
              >
                <X size={14} aria-hidden="true" />
                <span>Kapat</span>
              </button>
            </Popover.Close>
          </div>

          {/* 1. Yazı Boyutu */}
          <div>
            <div style={{ fontSize: "0.875rem", fontWeight: 650, marginBottom: 6 }} id="a11y-font-label">
              Yazı Boyutu
            </div>
            <div className="if-segmented" role="group" aria-labelledby="a11y-font-label" style={{ width: "100%" }}>
              {(
                [
                  ["100", "Normal (%100)"],
                  ["115", "Büyük (%115)"],
                  ["130", "Çok Büyük (%130)"],
                ] as ReadonlyArray<[FontScale, string]>
              ).map(([scale, label]) => (
                <button
                  key={scale}
                  type="button"
                  aria-pressed={fontScale === scale}
                  className={`if-seg-btn ${fontScale === scale ? "active" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => {
                    setFontScale(scale);
                    showToast(`Yazı boyutu %${scale} olarak ayarlandı.`);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Yüksek Kontrast Modu */}
          <div className="if-switch-row">
            <div>
              <label htmlFor="a11y-hc-switch" style={{ fontSize: "0.875rem", fontWeight: 650, display: "block" }}>
                Yüksek Kontrast Modu
              </label>
              <small className="if-muted" style={{ fontSize: "0.75rem" }}>
                2px kenarlıklar ve WCAG AAA kontrast
              </small>
            </div>
            <Switch.Root
              id="a11y-hc-switch"
              className="if-switch"
              checked={highContrast}
              onCheckedChange={(next) => {
                setHighContrast(next);
                showToast(next ? "Yüksek kontrast modu açıldı." : "Yüksek kontrast modu kapatıldı.");
              }}
            >
              <Switch.Thumb className="if-switch-thumb" />
            </Switch.Root>
          </div>

          {/* 3. Tema */}
          <div>
            <div style={{ fontSize: "0.875rem", fontWeight: 650, marginBottom: 6 }} id="a11y-theme-label">
              Tema
            </div>
            <div className="if-segmented" role="group" aria-labelledby="a11y-theme-label" style={{ width: "100%" }}>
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
                  style={{ flex: 1, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 4 }}
                  onClick={() => setThemePref(pref)}
                >
                  {icon}
                  <span>{lbl}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 4. Hareketi Azalt */}
          <div className="if-switch-row">
            <div>
              <label htmlFor="a11y-rm-switch" style={{ fontSize: "0.875rem", fontWeight: 650, display: "block" }}>
                Hareketi Azalt
              </label>
              <small className="if-muted" style={{ fontSize: "0.75rem" }}>
                Animasyonları ve 3D hareketleri kapatır
              </small>
            </div>
            <Switch.Root
              id="a11y-rm-switch"
              className="if-switch"
              checked={reducedMotion}
              onCheckedChange={(next) => {
                setReducedMotion(next);
                showToast(next ? "Hareket azaltma etkinleştirildi." : "Hareket azaltma kapatıldı.");
              }}
            >
              <Switch.Thumb className="if-switch-thumb" />
            </Switch.Root>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
