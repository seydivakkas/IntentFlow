import React from "react";
import type { RankedSuggestionCard } from "@shared/types";
import { dash, intentLabel } from "../lib/format";
import { SparkBar } from "./SparkBar";

interface SuggestionCardProps {
  card: RankedSuggestionCard;
  rankIdx: number;
  isPinned: boolean;
  showScores: boolean;
  compact: boolean;
  outputFormat: string;
  maxPromptTokens: number | string;
  busy: boolean;
  onExecute: (card: RankedSuggestionCard) => void;
  onEdit: (card: RankedSuggestionCard) => void;
  onTogglePin: (card: RankedSuggestionCard) => void;
  onPreview: (card: RankedSuggestionCard) => void;
  onRate: (card: RankedSuggestionCard, rating: 1 | -1) => void;
  onDismiss: (card: RankedSuggestionCard) => void;
}

export const SuggestionCard: React.FC<SuggestionCardProps> = ({
  card,
  rankIdx,
  isPinned,
  showScores,
  compact,
  outputFormat,
  maxPromptTokens,
  busy,
  onExecute,
  onEdit,
  onTogglePin,
  onPreview,
  onRate,
  onDismiss,
}) => {
  const reason = isPinned ? "Sabitlendi" : dash(card.features?.reason);

  return (
    <div className={`if-sugg-card ${rankIdx === 0 ? "top" : ""}`}>
      <div className="if-between">
        <div className="if-row" style={{ gap: 6 }}>
          <span className="if-badge">{intentLabel(card.intent)}</span>
          {rankIdx === 0 && <span className="if-top-pill">#1 En uygun</span>}
          {isPinned && <span className="if-pin-pill">Sabit</span>}
        </div>
        {showScores ? (
          <strong className="mono" style={{ color: "var(--if-accent)", fontSize: 13 }}>
            {card.score.toFixed(2)}
          </strong>
        ) : (
          <small className="if-muted mono">#{card.rank}</small>
        )}
      </div>

      <button
        type="button"
        className="if-sugg-trigger"
        disabled={busy}
        onClick={() => onExecute(card)}
      >
        {card.label}
      </button>

      {!compact && (
        <div>
          <div style={{ fontSize: 12, color: "var(--if-muted)" }}>{reason}</div>
          <div style={{ fontSize: 11.5, color: "var(--if-muted)", marginTop: 2 }}>
            {dash(outputFormat)} · ~{dash(maxPromptTokens)} tok
          </div>
          <SparkBar features={card.features} />
        </div>
      )}

      <div className="if-row" style={{ gap: 5, marginTop: "auto" }}>
        <button type="button" className="if-btn if-btn-xs" disabled={busy} onClick={() => onEdit(card)}>
          Düzenle
        </button>
        {!compact && (
          <button
            type="button"
            className={`if-btn if-btn-xs ${isPinned ? "if-btn-primary" : ""}`}
            disabled={busy}
            onClick={() => onTogglePin(card)}
          >
            {isPinned ? "Sabitli" : "Sabitle"}
          </button>
        )}
        <button type="button" className="if-btn if-btn-xs" disabled={busy} onClick={() => onPreview(card)}>
          Önizle
        </button>
        {!compact && (
          <>
            <button type="button" className="if-btn if-btn-xs" disabled={busy} onClick={() => onRate(card, 1)}>
              Uygun
            </button>
            <button type="button" className="if-btn if-btn-xs" disabled={busy} onClick={() => onRate(card, -1)}>
              Uygun değil
            </button>
          </>
        )}
        <button type="button" className="if-btn if-btn-xs" disabled={busy} onClick={() => onDismiss(card)}>
          Kaldır
        </button>
      </div>
    </div>
  );
};
