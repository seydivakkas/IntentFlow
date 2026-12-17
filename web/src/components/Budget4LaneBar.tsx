import React from "react";
import type { BudgetAllocation } from "@shared/types";
import { BUDGET_MODE_LABELS, intentLabel } from "../lib/format";

interface Budget4LaneBarProps {
  budget: BudgetAllocation | null | undefined;
}

const LANES: ReadonlyArray<{
  key: keyof BudgetAllocation["segments"];
  label: string;
  color: string;
}> = [
  { key: "system_fidelity", label: "Sistem & Sadakat", color: "var(--if-caff)" },
  { key: "chat_context", label: "Sohbet Bağlamı", color: "var(--if-crel)" },
  { key: "prompt_expansion", label: "Prompt Genişletme", color: "var(--if-clrn)" },
  { key: "response_reserve", label: "Yanıt Rezervi", color: "var(--if-cnov)" },
];

export const Budget4LaneBar: React.FC<Budget4LaneBarProps> = ({ budget }) => {
  if (!budget || !budget.segments) {
    return (
      <div className="if-panel-soft">
        <small className="if-muted">4 şeritli bütçe: -</small>
      </div>
    );
  }

  const modeLbl = BUDGET_MODE_LABELS[budget.mode] ?? budget.mode;
  const intentTxt = budget.intent ? ` · Niyet: ${intentLabel(budget.intent)}` : "";

  return (
    <div className="if-panel-soft if-stack" style={{ gap: 8 }}>
      <div className="if-between">
        <small style={{ fontWeight: 700, letterSpacing: "0.04em", color: "var(--if-muted)" }}>
          4 ŞERİTLİ BÜTÇE · {modeLbl}
          {intentTxt}
        </small>
        <small className="mono" style={{ fontWeight: 700 }}>
          {budget.n_ctx} tok
        </small>
      </div>
      <div className="if-4lane-bar">
        {LANES.map((lane) => {
          const pct = Math.max(0, budget.percentages[lane.key] ?? 0);
          return (
            <div
              key={lane.key}
              title={`${lane.label}: ${budget.segments[lane.key]} tok (%${pct})`}
              style={{ width: `${pct}%`, background: lane.color, transition: "width 0.25s ease" }}
            />
          );
        })}
      </div>
      <div className="if-row" style={{ gap: 12, fontSize: 11.5 }}>
        {LANES.map((lane) => (
          <span key={lane.key} className="if-row" style={{ gap: 5 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 99,
                background: lane.color,
                display: "inline-block",
              }}
            />
            <span className="if-muted">{lane.label}:</span>
            <strong className="mono">
              {budget.segments[lane.key]} ({budget.percentages[lane.key]}%)
            </strong>
          </span>
        ))}
      </div>
    </div>
  );
};
