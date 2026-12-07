import React from "react";
import type { RankingWeights } from "@shared/types";

const PARTS: ReadonlyArray<{ key: keyof RankingWeights; label: string; color: string }> = [
  { key: "relevance", label: "Bağlam", color: "var(--if-crel)" },
  { key: "intent_affinity", label: "Niyet", color: "var(--if-caff)" },
  { key: "learned", label: "Öğrenme", color: "var(--if-clrn)" },
  { key: "novelty", label: "Yenilik", color: "var(--if-cnov)" },
];

export const RankingBar: React.FC<{ weights: RankingWeights | null | undefined }> = ({ weights }) => {
  if (!weights) return <small className="if-muted">-</small>;
  const total = weights.relevance + weights.intent_affinity + weights.learned + weights.novelty;
  if (total <= 0) return <small className="if-muted">-</small>;

  return (
    <div className="if-stack" style={{ gap: 7 }}>
      <div className="if-4lane-bar">
        {PARTS.map((p) => {
          const pct = (weights[p.key] / total) * 100;
          return <div key={p.key} style={{ width: `${pct}%`, background: p.color }} />;
        })}
      </div>
      <div className="if-row" style={{ gap: 12, fontSize: 12 }}>
        {PARTS.map((p) => {
          const pct = ((weights[p.key] / total) * 100).toFixed(0);
          return (
            <span key={p.key} className="if-row" style={{ gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: 99, background: p.color, display: "inline-block" }} />
              <span className="if-muted">{p.label}:</span>
              <strong className="mono">%{pct}</strong>
            </span>
          );
        })}
      </div>
    </div>
  );
};
