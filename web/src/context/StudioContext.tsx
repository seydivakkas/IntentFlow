import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type {
  ConfigView,
  ContextAnalysisResponse,
  ConversationDetail,
  ConversationExport,
  ConversationSummary,
  HealthResponse,
  PreviewResponse,
} from "@shared/types";
import { api, LocalApiError } from "../lib/api";

export type PageId = "P01" | "P02" | "P03" | "P04" | "P05" | "P06" | "P07" | "P08";
export type ThemePref = "dark" | "light" | "auto";
export type FontScale = "100" | "115" | "130";
export type SugViewMode = "wide" | "compact" | "hidden";
export type InspectorTab = "context" | "scores" | "prompt";

interface StudioContextValue {
  page: PageId;
  setPage: (p: PageId) => void;
  apiOk: boolean;
  apiError: string;
  health: HealthResponse | null;
  config: ConfigView | null;
  conversations: ConversationSummary[];
  cid: string | null;
  setCid: (id: string | null) => void;
  conversationData: ConversationDetail | null;
  analysis: ContextAnalysisResponse | null;
  exportData: ConversationExport | null;
  busy: boolean;
  busyLabel: string;
  setBusyState: (busy: boolean, label?: string) => void;
  refreshAll: (targetCid?: string | null) => Promise<void>;
  refreshConversation: (targetCid?: string | null) => Promise<void>;

  // UI & Accessibility state (DESIGN.md Section 6)
  themePref: ThemePref;
  setThemePref: (t: ThemePref) => void;
  resolvedTheme: "dark" | "light";
  fontScale: FontScale;
  setFontScale: (s: FontScale) => void;
  highContrast: boolean;
  setHighContrast: (v: boolean) => void;
  reducedMotion: boolean;
  setReducedMotion: (v: boolean) => void;
  a11yOpen: boolean;
  setA11yOpen: (v: boolean) => void;
  enable3D: boolean;
  setEnable3D: (v: boolean) => void;
  inspectorOpen: boolean;
  setInspectorOpen: (v: boolean) => void;
  inspectorTab: InspectorTab;
  setInspectorTab: (t: InspectorTab) => void;
  sugView: SugViewMode;
  setSugView: (m: SugViewMode) => void;
  showScores: boolean;
  setShowScores: (v: boolean) => void;
  showPromptBanner: boolean;
  setShowPromptBanner: (v: boolean) => void;
  pinnedSuggestionIds: string[];
  setPinnedSuggestionIds: React.Dispatch<React.SetStateAction<string[]>>;
  previewPrompt: PreviewResponse | null;
  setPreviewPrompt: (p: PreviewResponse | null) => void;
  draftEditText: string;
  setDraftEditText: (t: string) => void;
  draftEditOpen: boolean;
  setDraftEditOpen: (v: boolean) => void;
  lastConsent: boolean;
  setLastConsent: (v: boolean) => void;
  cmdOpen: boolean;
  setCmdOpen: (v: boolean) => void;
  toast: string | null;
  showToast: (msg: string) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const StudioProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [page, setPage] = useState<PageId>("P01");
  const [apiOk, setApiOk] = useState(true);
  const [apiError, setApiError] = useState("");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [cid, setCidState] = useState<string | null>(null);
  const [conversationData, setConversationData] = useState<ConversationDetail | null>(null);
  const [analysis, setAnalysis] = useState<ContextAnalysisResponse | null>(null);
  const [exportData, setExportData] = useState<ConversationExport | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("");

  const [themePref, setThemePrefState] = useState<ThemePref>(() => readStorage<ThemePref>("if_theme", "dark"));
  const [systemDark, setSystemDark] = useState<boolean>(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [fontScale, setFontScaleState] = useState<FontScale>(() => readStorage<FontScale>("if_font_scale", "100"));
  const [highContrast, setHighContrastState] = useState<boolean>(() => readStorage<boolean>("if_high_contrast", false));
  const [reducedMotion, setReducedMotionState] = useState<boolean>(() => {
    const stored = readStorage<boolean | null>("if_reduced_motion", null);
    if (stored !== null) return stored;
    return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  const [a11yOpen, setA11yOpen] = useState<boolean>(false);
  const [enable3D, setEnable3DState] = useState<boolean>(() => readStorage<boolean>("if_enable_3d", true));
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("context");
  const [sugView, setSugView] = useState<SugViewMode>("wide");
  const [showScores, setShowScores] = useState<boolean>(true);
  const [showPromptBanner, setShowPromptBanner] = useState<boolean>(true);
  const [pinnedSuggestionIds, setPinnedSuggestionIds] = useState<string[]>([]);
  const [previewPrompt, setPreviewPrompt] = useState<PreviewResponse | null>(null);
  const [draftEditText, setDraftEditText] = useState<string>("");
  const [draftEditOpen, setDraftEditOpen] = useState<boolean>(false);
  const [lastConsent, setLastConsent] = useState<boolean>(false);
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const setThemePref = useCallback((t: ThemePref) => {
    setThemePrefState(t);
    try {
      localStorage.setItem("if_theme", JSON.stringify(t));
    } catch {
      // ignore
    }
  }, []);

  const setFontScale = useCallback((s: FontScale) => {
    setFontScaleState(s);
    try {
      localStorage.setItem("if_font_scale", JSON.stringify(s));
    } catch {
      // ignore
    }
  }, []);

  const setHighContrast = useCallback((v: boolean) => {
    setHighContrastState(v);
    try {
      localStorage.setItem("if_high_contrast", JSON.stringify(v));
    } catch {
      // ignore
    }
  }, []);

  const setReducedMotion = useCallback((v: boolean) => {
    setReducedMotionState(v);
    try {
      localStorage.setItem("if_reduced_motion", JSON.stringify(v));
    } catch {
      // ignore
    }
  }, []);

  const setEnable3D = useCallback((v: boolean) => {
    setEnable3DState(v);
    try {
      localStorage.setItem("if_enable_3d", JSON.stringify(v));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  const resolvedTheme: "dark" | "light" = themePref === "auto" ? (systemDark ? "dark" : "light") : themePref;

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    document.documentElement.setAttribute("data-font-scale", fontScale);
  }, [fontScale]);

  useEffect(() => {
    if (highContrast) {
      document.documentElement.setAttribute("data-contrast", "high");
    } else {
      document.documentElement.removeAttribute("data-contrast");
    }
  }, [highContrast]);

  useEffect(() => {
    if (reducedMotion) {
      document.documentElement.setAttribute("data-reduced-motion", "true");
    } else {
      document.documentElement.removeAttribute("data-reduced-motion");
    }
  }, [reducedMotion]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setA11yOpen(false);
        setCmdOpen((prev) => !prev);
      } else if (e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setCmdOpen(false);
        setA11yOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
        setA11yOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const setBusyState = useCallback((b: boolean, label = "") => {
    setBusy(b);
    setBusyLabel(label);
  }, []);

  const loadConversationDetails = useCallback(async (targetId: string | null) => {
    if (!targetId) {
      setConversationData(null);
      setAnalysis(null);
      setExportData(null);
      return;
    }
    const [detail, ctxAna, exp] = await Promise.all([
      api.getConversation(targetId),
      api.contextAnalysis(targetId),
      api.exportConversation(targetId),
    ]);
    setConversationData(detail);
    setAnalysis(ctxAna);
    setExportData(exp);
    const validIds = new Set((detail.latest?.suggestions ?? []).map((s) => s.id));
    setPinnedSuggestionIds((prev) => prev.filter((id) => validIds.has(id)));
  }, []);

  const refreshConversation = useCallback(
    async (targetCid?: string | null) => {
      const active = targetCid !== undefined ? targetCid : cid;
      try {
        await loadConversationDetails(active);
      } catch (err) {
        if (err instanceof LocalApiError) {
          showToast(`Veri güncellenemedi: ${err.code}`);
        }
      }
    },
    [cid, loadConversationDetails, showToast],
  );

  const refreshAll = useCallback(
    async (targetCid?: string | null) => {
      try {
        const [h, c, convs] = await Promise.all([api.health(), api.config(), api.listConversations()]);
        setHealth(h);
        setConfig(c);
        setConversations(convs);
        setApiOk(true);
        setApiError("");

        const ids = convs.map((x) => x.id);
        let nextCid = targetCid !== undefined ? targetCid : cid;
        if (!nextCid || !ids.includes(nextCid)) {
          nextCid = ids[0] ?? null;
        }
        setCidState(nextCid);
        await loadConversationDetails(nextCid);
      } catch (err) {
        setApiOk(false);
        setApiError(err instanceof LocalApiError ? err.code : "LOCAL_API_UNREACHABLE");
      }
    },
    [cid, loadConversationDetails],
  );

  const setCid = useCallback(
    (id: string | null) => {
      setCidState(id);
      setPreviewPrompt(null);
      setPinnedSuggestionIds([]);
      setDraftEditOpen(false);
      void loadConversationDetails(id);
    },
    [loadConversationDetails],
  );

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <StudioContext.Provider
      value={{
        page,
        setPage,
        apiOk,
        apiError,
        health,
        config,
        conversations,
        cid,
        setCid,
        conversationData,
        analysis,
        exportData,
        busy,
        busyLabel,
        setBusyState,
        refreshAll,
        refreshConversation,
        themePref,
        setThemePref,
        resolvedTheme,
        fontScale,
        setFontScale,
        highContrast,
        setHighContrast,
        reducedMotion,
        setReducedMotion,
        a11yOpen,
        setA11yOpen,
        enable3D: enable3D && !reducedMotion,
        setEnable3D,
        inspectorOpen,
        setInspectorOpen,
        inspectorTab,
        setInspectorTab,
        sugView,
        setSugView,
        showScores,
        setShowScores,
        showPromptBanner,
        setShowPromptBanner,
        pinnedSuggestionIds,
        setPinnedSuggestionIds,
        previewPrompt,
        setPreviewPrompt,
        draftEditText,
        setDraftEditText,
        draftEditOpen,
        setDraftEditOpen,
        lastConsent,
        setLastConsent,
        cmdOpen,
        setCmdOpen,
        toast,
        showToast,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
};

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error("useStudio must be used within StudioProvider");
  return ctx;
}
