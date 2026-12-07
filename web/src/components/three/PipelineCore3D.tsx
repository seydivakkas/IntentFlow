import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Float, Line, OrbitControls } from "@react-three/drei";
import type { Group, Mesh } from "three";
import type { BudgetAllocation, FidelityReport, RankedSuggestionCard } from "@shared/types";
import { dash, formatFidelityHudLabel, intentLabel } from "../../lib/format";
import { LabelSprite } from "./LabelSprite";
import { isMobileDevice, WebGLGuard } from "./WebGLGuard";

interface PipelineCore3DProps {
  enabled: boolean;
  height?: number;
  busy?: boolean;
  modelName: string;
  modelLoaded: boolean;
  fidelity: FidelityReport | null;
  budget: BudgetAllocation | null;
  suggestions: RankedSuggestionCard[];
  activeIntent?: string | null;
  turnCount?: number;
  theme?: "dark" | "light";
}

const MODULES = [
  { id: "M01", label: "Context", angle: 0, color: "#38bdf8" },
  { id: "M02", label: "Intent", angle: Math.PI / 3, color: "#a78bfa" },
  { id: "M03", label: "NextQuery", angle: (2 * Math.PI) / 3, color: "#2dd4bf" },
  { id: "M04", label: "Ranking", angle: Math.PI, color: "#fbbf24" },
  { id: "M05", label: "PromptExp", angle: (4 * Math.PI) / 3, color: "#f472b6" },
  { id: "M06", label: "Learning", angle: (5 * Math.PI) / 3, color: "#34d399" },
] as const;

function coreColorFromFidelity(
  fidelity: FidelityReport | null,
  modelLoaded: boolean,
  theme: "dark" | "light",
): string {
  const isLight = theme === "light";
  if (!modelLoaded) return isLight ? "#dc2626" : "#f87171";
  if (!fidelity) return isLight ? "#0d9488" : "#2dd4bf";
  if (fidelity.total_items === 0 || fidelity.score_pct >= 85) return isLight ? "#059669" : "#34d399";
  if (fidelity.score_pct >= 60) return isLight ? "#d97706" : "#f5d07a";
  return isLight ? "#dc2626" : "#f87171";
}

interface CoreSceneProps {
  busy: boolean;
  coreColor: string;
  budget: BudgetAllocation | null;
  suggestions: RankedSuggestionCard[];
  theme: "dark" | "light";
  onHoverInfo: (info: string | null) => void;
}

const NeuralCoreScene: React.FC<CoreSceneProps> = ({ busy, coreColor, budget, suggestions, theme, onHoverInfo }) => {
  const coreRef = useRef<Mesh>(null);
  const ringGroupRef = useRef<Group>(null);
  const satGroupRef = useRef<Group>(null);

  const ringRadii = useMemo(() => {
    const pct = budget?.percentages;
    return [
      { r: 1.55, color: "#a78bfa", tube: 0.018 + ((pct?.system_fidelity ?? 12.5) / 100) * 0.04, tilt: 0.42 },
      { r: 2.05, color: "#38bdf8", tube: 0.02 + ((pct?.chat_context ?? 52.5) / 100) * 0.05, tilt: -0.35 },
      { r: 2.55, color: "#2dd4bf", tube: 0.018 + ((pct?.prompt_expansion ?? 17.5) / 100) * 0.04, tilt: 0.28 },
      { r: 3.0, color: "#fbbf24", tube: 0.018 + ((pct?.response_reserve ?? 17.5) / 100) * 0.04, tilt: -0.2 },
    ];
  }, [budget]);

  const modulePoints = useMemo(() => {
    return MODULES.map((m) => {
      const r = 2.35;
      return {
        ...m,
        pos: [Math.cos(m.angle) * r, Math.sin(m.angle * 2) * 0.42, Math.sin(m.angle) * r] as [number, number, number],
      };
    });
  }, []);

  const ringLine = useMemo(() => {
    const pts = modulePoints.map((m) => m.pos);
    pts.push(modulePoints[0].pos);
    return pts;
  }, [modulePoints]);

  useFrame((_, delta) => {
    const speed = busy ? 1.85 : 0.38;
    if (coreRef.current) {
      coreRef.current.rotation.y += delta * speed;
      coreRef.current.rotation.x += delta * speed * 0.45;
    }
    if (ringGroupRef.current) {
      ringGroupRef.current.rotation.y -= delta * (busy ? 0.65 : 0.16);
    }
    if (satGroupRef.current) {
      satGroupRef.current.rotation.y += delta * (busy ? 1.1 : 0.25);
    }
  });

  const satColors = ["#2dd4bf", "#a78bfa", "#fbbf24"];

  return (
    <>
      <ambientLight intensity={0.65} />
      <directionalLight position={[5, 7, 5]} intensity={1.15} color="#e6edf5" />
      <pointLight position={[-4, -2, -3]} intensity={0.9} color={coreColor} />

      {/* Central ACPQE Fidelity Core */}
      <Float speed={busy ? 3 : 1.4} rotationIntensity={0.25} floatIntensity={0.35}>
        <mesh ref={coreRef}>
          <icosahedronGeometry args={[0.92, 1]} />
          <meshStandardMaterial
            color={coreColor}
            emissive={coreColor}
            emissiveIntensity={busy ? 0.55 : 0.25}
            roughness={0.25}
            metalness={0.65}
            wireframe
          />
        </mesh>
        <mesh>
          <octahedronGeometry args={[0.52, 0]} />
          <meshStandardMaterial
            color={coreColor}
            emissive={coreColor}
            emissiveIntensity={busy ? 0.8 : 0.4}
            roughness={0.2}
            metalness={0.4}
          />
        </mesh>
      </Float>

      {/* 4-Lane Token Budget Orbital Rings */}
      <group ref={ringGroupRef}>
        {ringRadii.map((ring, i) => (
          <mesh key={i} rotation={[Math.PI / 2 + ring.tilt, ring.tilt * 0.6, 0]}>
            <torusGeometry args={[ring.r, ring.tube, 10, 64]} />
            <meshStandardMaterial
              color={ring.color}
              emissive={ring.color}
              emissiveIntensity={0.35}
              transparent
              opacity={0.72}
            />
          </mesh>
        ))}

        {/* 6 Core ACPQE Module Nodes */}
        <Line points={ringLine} color={theme === "light" ? "#64748b" : "#334155"} lineWidth={1.2} transparent opacity={0.6} />
        {modulePoints.map((m) => (
          <group key={m.id} position={m.pos}>
            <mesh
              onPointerOver={(e) => {
                e.stopPropagation();
                onHoverInfo(`${m.id} · ${m.label}`);
              }}
              onPointerOut={() => onHoverInfo(null)}
            >
              <sphereGeometry args={[0.17, 16, 16]} />
              <meshStandardMaterial color={m.color} emissive={m.color} emissiveIntensity={0.55} roughness={0.25} />
            </mesh>
            <LabelSprite
              text={m.id}
              borderColor={m.color}
              theme={theme}
              position={[0, 0.42, 0]}
              scale={[0.8, 0.4, 1]}
              referenceDistance={6.6}
            />
          </group>
        ))}
      </group>

      {/* Live Ranked Suggestion Satellites (1–5) */}
      <group ref={satGroupRef}>
        {suggestions.slice(0, 5).map((card, idx, arr) => {
          const satCount = Math.max(1, arr.length);
          const angle = (idx * 2 * Math.PI) / satCount + 0.5;
          const radius = 3.25 - Math.min(0.65, card.score * 0.6);
          const y = 0.65 + card.score * 0.6 - idx * 0.16;
          const extendedColors = [...satColors, "#38bdf8", "#f472b6"];
          const color = extendedColors[idx] ?? "#2dd4bf";
          return (
            <mesh
              key={card.id}
              position={[Math.cos(angle) * radius, y, Math.sin(angle) * radius]}
              onPointerOver={(e) => {
                e.stopPropagation();
                onHoverInfo(`#${card.rank} (${card.score.toFixed(2)}) · ${intentLabel(card.intent)}: ${card.label}`);
              }}
              onPointerOut={() => onHoverInfo(null)}
            >
              <dodecahedronGeometry args={[0.19 + card.score * 0.08, 0]} />
              <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.65} roughness={0.2} />
            </mesh>
          );
        })}
      </group>

      <OrbitControls enableZoom={false} enablePan={false} autoRotate={false} />
    </>
  );
};

export const PipelineCore3D: React.FC<PipelineCore3DProps> = ({
  enabled,
  height = 230,
  busy = false,
  modelName,
  modelLoaded,
  fidelity,
  budget,
  suggestions,
  activeIntent,
  turnCount,
  theme = "dark",
}) => {
  const [hoverInfo, setHoverInfo] = useState<string | null>(null);
  const coreColor = coreColorFromFidelity(fidelity, modelLoaded, theme);
  const mobile = isMobileDevice();
  const isLight = theme === "light";

  useEffect(() => {
    document.body.style.cursor = hoverInfo ? "pointer" : "";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hoverInfo]);

  const fidLabel = formatFidelityHudLabel(fidelity);

  const svgFallback = (
    <div
      className="if-3d-stage"
      style={{
        height,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 14,
      }}
    >
      <div className="if-between">
        <span className="if-pill if-pill-accent">ACPQE-2B Boru Hattı (2D Yedek Görünüm)</span>
        <span className="if-pill">{fidLabel}</span>
      </div>
      <svg viewBox="0 0 600 120" style={{ width: "100%", height: "100%", maxHeight: 130 }} role="img" aria-label="ACPQE-2B 6 Modül Diyagramı">
        <line x1="55" y1="60" x2="545" y2="60" stroke={coreColor} strokeWidth="2" strokeDasharray="4 4" opacity="0.6" />
        {MODULES.map((m, i) => {
          const x = 55 + i * 98;
          return (
            <g key={m.id}>
              <circle
                cx={x}
                cy={60}
                r={22}
                fill={isLight ? "rgba(255,255,255,0.95)" : "rgba(15,22,35,0.88)"}
                stroke={m.color}
                strokeWidth="2"
              />
              <text x={x} y={58} textAnchor="middle" fill={isLight ? "#0f172a" : "#e6edf5"} fontSize="11" fontWeight="700">
                {m.id}
              </text>
              <text x={x} y={71} textAnchor="middle" fill={isLight ? "#475569" : "#8fa3bc"} fontSize="8.5">
                {m.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="if-between" style={{ fontSize: 12, color: "var(--if-muted)" }}>
        <span>Model: {dash(modelName)}</span>
        <span>Niyet: {intentLabel(activeIntent)} · Tur: {turnCount ?? "-"}</span>
      </div>
    </div>
  );

  return (
    <WebGLGuard enabled={enabled} height={height} fallback={svgFallback}>
      <div className="if-3d-stage" style={{ height }}>
        <div className="if-3d-hud">
          <span className="if-3d-hud-pill">
            {busy ? "● CANLI ÇIKARIM" : modelLoaded ? "● 3D ACPQE ÇEKİRDEĞİ" : "○ MODEL YÜKLÜ DEĞİL"} · {dash(modelName)}
          </span>
          <span className="if-3d-hud-pill">
            {fidLabel} · Niyet: {intentLabel(activeIntent)}
          </span>
        </div>

        <Canvas
          dpr={mobile ? 1 : [1, 1.5]}
          performance={{ min: 0.5 }}
          camera={{ position: [0, 2.15, 6.75], fov: 42 }}
          gl={{ antialias: true, powerPreference: "high-performance" }}
        >
          <NeuralCoreScene
            busy={busy}
            coreColor={coreColor}
            budget={budget}
            suggestions={suggestions}
            theme={theme}
            onHoverInfo={setHoverInfo}
          />
        </Canvas>

        <div className="if-3d-footer">
          <span className="if-3d-hud-pill" style={{ maxWidth: "70%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {hoverInfo ?? `Sürükleyerek döndürün · 6 Modül + 4 Bütçe Halkası + ${suggestions.length || 0} Aday Uydusu`}
          </span>
          <span className="if-3d-hud-pill">
            Öneri: {suggestions.length || "-"} · Tur: {turnCount ?? "-"}
          </span>
        </div>
      </div>
    </WebGLGuard>
  );
};
