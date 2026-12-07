import React, { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
  Vector3,
  type Sprite,
} from "three";

interface LabelSpriteProps {
  text: string;
  borderColor: string;
  position: [number, number, number];
  scale?: [number, number, number];
  theme?: "dark" | "light";
  referenceDistance?: number;
}

const LIGHT_BORDER_MAP: Record<string, string> = {
  "#2dd4bf": "#0d9488",
  "#38bdf8": "#0284c7",
  "#a78bfa": "#7c3aed",
  "#fbbf24": "#d97706",
  "#f5d07a": "#b45309",
  "#f472b6": "#db2777",
  "#34d399": "#059669",
  "#475569": "#475569",
  "#94a3b8": "#64748b",
};

function createBadgeTexture(text: string, borderColor: string, theme: "dark" | "light"): CanvasTexture {
  const canvas = document.createElement("canvas");
  // Power-of-two 2:1 canvas enables crisp hardware mipmaps (LinearMipmapLinearFilter) at every orbit distance.
  const w = 256;
  const h = 128;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    const pad = 10;
    const radius = (h - pad * 2) / 2;
    const isLight = theme === "light";
    const stroke = isLight ? (LIGHT_BORDER_MAP[borderColor.toLowerCase()] ?? borderColor) : borderColor;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, radius);
    if (isLight) {
      ctx.shadowColor = "rgba(15, 23, 42, 0.22)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = "rgba(255, 255, 255, 0.98)";
    } else {
      ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
      ctx.shadowBlur = 9;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = "rgba(7, 12, 21, 0.96)";
    }
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, radius);
    ctx.lineWidth = 7;
    ctx.strokeStyle = stroke;
    ctx.stroke();

    let fontSize = 60;
    const fontFamily = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx.font = `800 ${fontSize}px ${fontFamily}`;
    const maxTextWidth = w - pad * 2 - 34;
    const measured = ctx.measureText(text).width;
    if (measured > maxTextWidth && measured > 0) {
      fontSize = Math.max(32, Math.floor((fontSize * maxTextWidth) / measured));
      ctx.font = `800 ${fontSize}px ${fontFamily}`;
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = isLight ? "#0f172a" : "#f8fafc";
    ctx.fillText(text, w / 2, h / 2 + 2);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pure WebGL pill label rendered as a Three.js Sprite (CanvasTexture).
 * Avoids drei <Html> ReactDOM portal unmount races in React 19 and per-frame DOM reflows.
 */
export const LabelSprite: React.FC<LabelSpriteProps> = ({
  text,
  borderColor,
  position,
  scale = [0.84, 0.42, 1],
  theme = "dark",
  referenceDistance = 6.2,
}) => {
  const spriteRef = useRef<Sprite>(null);
  const worldPosRef = useRef(new Vector3());
  const texture = useMemo(() => createBadgeTexture(text, borderColor, theme), [text, borderColor, theme]);

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  useFrame(({ camera }) => {
    const sprite = spriteRef.current;
    if (!sprite) return;
    sprite.getWorldPosition(worldPosRef.current);
    const dist = camera.position.distanceTo(worldPosRef.current);
    const factor = Math.max(0.84, Math.min(1.42, dist / referenceDistance));
    sprite.scale.set(scale[0] * factor, scale[1] * factor, 1);
  });

  return (
    <sprite ref={spriteRef} position={position} scale={scale} renderOrder={10}>
      <spriteMaterial map={texture} transparent depthTest={false} depthWrite={false} />
    </sprite>
  );
};
