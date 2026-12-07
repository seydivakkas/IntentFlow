import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Line, OrbitControls } from "@react-three/drei";
import type { Group } from "three";
import type { ContextAuditRow, ContextStrategy } from "@shared/types";
import { selectVisibleTopologyLabelIds, STRATEGY_LABELS } from "../../lib/format";
import { LabelSprite } from "./LabelSprite";
import { isMobileDevice, WebGLGuard } from "./WebGLGuard";

interface ContextTopology3DProps {
  enabled: boolean;
  strategy: ContextStrategy;
  auditRows: ContextAuditRow[];
  selectedId: string | null;
  theme?: "dark" | "light";
  onSelectMessage: (row: ContextAuditRow) => void;
}

function nodeColor(row: ContextAuditRow, theme: "dark" | "light" = "dark"): string {
  if (row.pinned) return theme === "light" ? "#d97706" : "#f5d07a";
  if (row.compressed) return theme === "light" ? "#7c3aed" : "#a78bfa";
  if (row.included) return theme === "light" ? "#0d9488" : "#2dd4bf";
  return theme === "light" ? "#94a3b8" : "#475569";
}

interface TopologySceneProps {
  rows: ContextAuditRow[];
  selectedId: string | null;
  hoveredId: string | null;
  theme: "dark" | "light";
  onSelect: (row: ContextAuditRow) => void;
  onHover: (row: ContextAuditRow | null) => void;
}

const TopologyScene: React.FC<TopologySceneProps> = ({ rows, selectedId, hoveredId, theme, onSelect, onHover }) => {
  const groupRef = useRef<Group>(null);

  const visibleLabelIds = useMemo(
    () => selectVisibleTopologyLabelIds(rows, selectedId, hoveredId, 4),
    [rows, selectedId, hoveredId],
  );

  const nodes = useMemo(() => {
    const count = Math.max(1, rows.length);
    return rows.map((row, idx) => {
      const t = count === 1 ? 0.5 : idx / (count - 1);
      // 1.55*PI arc leaves an 81-degree opening between T1 (anchor) and latest turn so their labels never stack.
      const angle = t * Math.PI * 1.55 - Math.PI * 0.775;
      const baseRadius = row.included ? 1.85 + (1 - row.weight) * 0.85 : 3.25;
      const x = Math.cos(angle) * baseRadius;
      const z = Math.sin(angle) * baseRadius;
      const y = row.pinned ? 0.72 : row.compressed ? -0.22 : row.included ? 0.2 * (row.weight - 0.5) : -0.62;
      const size = Math.max(0.14, Math.min(0.32, 0.14 + row.weight * 0.14));
      return {
        row,
        pos: [x, y, z] as [number, number, number],
        color: nodeColor(row, theme),
        size,
      };
    });
  }, [rows, theme]);

  const spine = useMemo(() => nodes.map((n) => n.pos), [nodes]);

  useFrame((_, delta) => {
    if (groupRef.current) {
      groupRef.current.rotation.y += delta * 0.12;
    }
  });

  return (
    <>
      <ambientLight intensity={0.7} />
      <directionalLight position={[4, 6, 4]} intensity={1.1} />
      <pointLight position={[0, 1.5, 0]} intensity={0.8} color="#2dd4bf" />

      <group ref={groupRef}>
        {/* Context Window Boundary Ring */}
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[2.55, 0.015, 8, 64]} />
          <meshStandardMaterial
            color={theme === "light" ? "#0d9488" : "#2dd4bf"}
            emissive={theme === "light" ? "#0d9488" : "#2dd4bf"}
            emissiveIntensity={0.35}
            transparent
            opacity={0.45}
          />
        </mesh>

        {spine.length >= 2 && (
          <Line
            points={spine}
            color={theme === "light" ? "#64748b" : "#334155"}
            lineWidth={1.3}
            transparent
            opacity={0.7}
          />
        )}

        {nodes.map((n) => {
          const isSelected = n.row.message_id === selectedId;
          const isHovered = n.row.message_id === hoveredId;
          const showLabel = visibleLabelIds.has(n.row.message_id);
          return (
            <group key={n.row.message_id} position={n.pos}>
              <mesh
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(n.row);
                }}
                onPointerOver={(e) => {
                  e.stopPropagation();
                  onHover(n.row);
                }}
                onPointerOut={() => onHover(null)}
              >
                <sphereGeometry
                  args={[isSelected ? n.size * 1.3 : isHovered ? n.size * 1.18 : n.size, 18, 18]}
                />
                <meshStandardMaterial
                  color={n.color}
                  emissive={n.color}
                  emissiveIntensity={
                    isSelected ? 0.9 : isHovered ? 0.72 : n.row.included ? 0.5 : theme === "light" ? 0.22 : 0.12
                  }
                  roughness={0.28}
                  metalness={theme === "light" ? 0.18 : 0.35}
                />
              </mesh>
              {showLabel && (
                <LabelSprite
                  text={`T${n.row.turn_index}${n.row.pinned ? " ★" : ""}`}
                  borderColor={n.color}
                  theme={theme}
                  position={[
                    0,
                    n.size + (isSelected || isHovered ? 0.56 : n.row.turn_index % 2 === 0 ? 0.56 : 0.34),
                    0,
                  ]}
                  scale={[0.78, 0.39, 1]}
                  referenceDistance={6.4}
                />
              )}
            </group>
          );
        })}
      </group>

      <OrbitControls enableZoom={false} enablePan={false} />
    </>
  );
};

export const ContextTopology3D: React.FC<ContextTopology3DProps> = ({
  enabled,
  strategy,
  auditRows,
  selectedId,
  theme = "dark",
  onSelectMessage,
}) => {
  const [hoveredRow, setHoveredRow] = useState<ContextAuditRow | null>(null);
  const height = 250;
  const mobile = isMobileDevice();

  useEffect(() => {
    document.body.style.cursor = hoveredRow ? "pointer" : "";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hoveredRow]);
  const hoverText = hoveredRow
    ? `T${hoveredRow.turn_index} · ${hoveredRow.role === "user" ? "SEN" : "ASİSTAN"} · ${hoveredRow.tokens} tok · w=${hoveredRow.weight.toFixed(2)} (${hoveredRow.reason})`
    : null;

  const fallback2D = (
    <div className="if-3d-stage" style={{ padding: 14, minHeight: 150 }}>
      <div className="if-between" style={{ marginBottom: 10 }}>
        <span className="if-pill if-pill-accent">Bağlam Topolojisi Haritası · {STRATEGY_LABELS[strategy]}</span>
        <span className="if-pill">{auditRows.length} mesaj</span>
      </div>
      {auditRows.length === 0 ? (
        <div className="if-muted" style={{ fontSize: 12.5 }}>Henüz mesaj yok.</div>
      ) : (
        <div className="if-row">
          {auditRows.map((row) => (
            <button
              key={row.message_id}
              type="button"
              onClick={() => onSelectMessage(row)}
              className="if-btn if-btn-xs"
              style={{
                borderColor: nodeColor(row, theme),
                background: row.message_id === selectedId ? "var(--if-accent-bg)" : undefined,
              }}
            >
              T{row.turn_index} · {row.role === "user" ? "SEN" : "AI"} · w={row.weight.toFixed(2)}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  if (auditRows.length === 0) {
    return fallback2D;
  }

  return (
    <WebGLGuard enabled={enabled} height={height} fallback={fallback2D}>
      <div className="if-3d-stage" style={{ height }}>
        <div className="if-3d-hud">
          <span className="if-3d-hud-pill">3D BAĞLAM TOPOLOJİSİ · {STRATEGY_LABELS[strategy]}</span>
          <span className="if-3d-hud-pill">
            Altın: Çıpa · Turkuaz: Dahil · Mor: Sıkıştırıldı · Gri: Pencere Dışı
          </span>
        </div>

        <Canvas
          dpr={mobile ? 1 : [1, 1.5]}
          performance={{ min: 0.5 }}
          camera={{ position: [0, 3.2, 5.6], fov: 44 }}
        >
          <TopologyScene
            rows={auditRows}
            selectedId={selectedId}
            hoveredId={hoveredRow?.message_id ?? null}
            theme={theme}
            onSelect={onSelectMessage}
            onHover={setHoveredRow}
          />
        </Canvas>

        <div className="if-3d-footer">
          <span className="if-3d-hud-pill" style={{ maxWidth: "85%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {hoverText ?? "Bir mesaj düğümüne tıklayarak denetleyin veya çıpa olarak sabitleyin"}
          </span>
        </div>
      </div>
    </WebGLGuard>
  );
};
