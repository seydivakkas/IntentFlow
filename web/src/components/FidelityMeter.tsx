import React from "react";
import type { FidelityReport } from "@shared/types";

interface FidelityMeterProps {
  fidelity: FidelityReport | null | undefined;
}

export const FidelityMeter: React.FC<FidelityMeterProps> = ({ fidelity }) => {
  if (!fidelity) {
    return (
      <div className="if-panel-soft">
        <small className="if-muted">Context Fidelity Guard: -</small>
      </div>
    );
  }

  const score = fidelity.score_pct;
  const cls =
    fidelity.total_items === 0 || score >= 85
      ? "if-fid-ok"
      : score >= 60
        ? "if-fid-warn"
        : "if-fid-drop";
  const fillColor =
    fidelity.total_items === 0 || score >= 85
      ? "var(--if-ok)"
      : score >= 60
        ? "var(--if-warn)"
        : "var(--if-danger)";

  return (
    <div className="if-panel-soft if-stack" style={{ gap: 6 }}>
      <div className="if-between">
        <small style={{ fontWeight: 700, letterSpacing: "0.04em", color: "var(--if-muted)" }}>
          CONTEXT FIDELITY GUARD
        </small>
        <span className={cls}>%{score.toFixed(1)}</span>
      </div>
      <div className="if-bar">
        <i style={{ width: `${Math.max(0, Math.min(100, score))}%`, background: fillColor }} />
      </div>
      <small className="if-muted">
        {fidelity.total_items > 0
          ? `${fidelity.preserved_count} / ${fidelity.total_items} kritik öğe korunuyor · ${fidelity.dropped_count} pencere dışı`
          : "Henüz çıkarılmış formül, kod veya kısıt öğesi yok."}
      </small>
    </div>
  );
};
