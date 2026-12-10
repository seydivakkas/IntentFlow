import React from "react";
import type { SuggestionFeatures } from "@shared/types";

export const SparkBar: React.FC<{ features: SuggestionFeatures | undefined }> = ({ features }) => {
  const c = features?.contributions;
  if (!c) return null;
  const total = c.relevance + c.intent_affinity + c.learned + c.novelty;
  if (total <= 0) return null;
  return (
    <div className="if-spark" title="Bağlam / Niyet / Öğrenme / Yenilik katkıları">
      <div style={{ width: `${(c.relevance / total) * 100}%`, background: "var(--if-crel)" }} />
      <div style={{ width: `${(c.intent_affinity / total) * 100}%`, background: "var(--if-caff)" }} />
      <div style={{ width: `${(c.learned / total) * 100}%`, background: "var(--if-clrn)" }} />
      <div style={{ width: `${(c.novelty / total) * 100}%`, background: "var(--if-cnov)" }} />
    </div>
  );
};
