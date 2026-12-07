import React, { Component, Suspense, useEffect, useState } from "react";

interface ErrorBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class ThreeErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function detectWebGL(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|Android/i.test(navigator.userAgent);
}

interface WebGLGuardProps {
  enabled: boolean;
  height: number;
  fallback: React.ReactNode;
  children: React.ReactNode;
}

export const WebGLGuard: React.FC<WebGLGuardProps> = ({ enabled, height, fallback, children }) => {
  const [supported, setSupported] = useState<boolean>(() => detectWebGL());

  useEffect(() => {
    setSupported(detectWebGL());
  }, []);

  if (!enabled || !supported) {
    return <>{fallback}</>;
  }

  const loader = (
    <div
      className="if-3d-stage"
      style={{
        height,
        display: "grid",
        placeItems: "center",
        color: "var(--if-muted)",
        fontSize: 12.5,
      }}
    >
      <span>3D WebGL sahnesi hazırlanıyor...</span>
    </div>
  );

  return (
    <ThreeErrorBoundary fallback={fallback}>
      <Suspense fallback={loader}>{children}</Suspense>
    </ThreeErrorBoundary>
  );
};
