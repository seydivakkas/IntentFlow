"""Studio v2 dark/light/auto CSS theme for the local Streamlit UI (no external assets)."""
from __future__ import annotations

DARK = {
    "scheme": "dark",
    "bg": "#090e17",
    "elev": "#0f1623",
    "side": "#0d1420",
    "panel": "#131c2b",
    "panelhover": "#182336",
    "field": "#0b121e",
    "border": "#233044",
    "borderstrong": "#32445e",
    "text": "#e6edf5",
    "muted": "#8fa3bc",
    "accent": "#2dd4bf",
    "accenthover": "#5eead4",
    "accentbg": "rgba(45,212,191,0.12)",
    "accentborder": "rgba(45,212,191,0.35)",
    "primary": "#062825",
    "button": "#1a2536",
    "bubble": "#1e3148",
    "bubbleborder": "#2c4666",
    "warn": "#f5d07a",
    "warnbg": "rgba(245,208,122,0.10)",
    "warnborder": "rgba(245,208,122,0.32)",
    "danger": "#f87171",
    "dangerbg": "rgba(248,113,113,0.12)",
    "dangerborder": "rgba(248,113,113,0.42)",
    "ok": "#34d399",
    "okbg": "rgba(52,211,153,0.12)",
    "okborder": "rgba(52,211,153,0.38)",
    "shieldbg": "rgba(245,208,122,0.09)",
    "shieldborder": "rgba(245,208,122,0.48)",
    "crel": "#38bdf8",
    "caff": "#a78bfa",
    "clrn": "#2dd4bf",
    "cnov": "#fbbf24",
    "shadow": "0 12px 32px rgba(0,0,0,0.35)",
}

LIGHT = {
    "scheme": "light",
    "bg": "#f3f6fa",
    "elev": "#ffffff",
    "side": "#ffffff",
    "panel": "#ffffff",
    "panelhover": "#f8fafc",
    "field": "#f5f8fc",
    "border": "#dce4ee",
    "borderstrong": "#c2cfdf",
    "text": "#132030",
    "muted": "#56697f",
    "accent": "#0d8a7e",
    "accenthover": "#0a7268",
    "accentbg": "rgba(13,138,126,0.10)",
    "accentborder": "rgba(13,138,126,0.32)",
    "primary": "#ffffff",
    "button": "#eef3f8",
    "bubble": "#e3eefb",
    "bubbleborder": "#c5dbf5",
    "warn": "#8a620b",
    "warnbg": "#fff8e6",
    "warnborder": "#edd393",
    "danger": "#dc2626",
    "dangerbg": "#fef2f2",
    "dangerborder": "#fca5a5",
    "ok": "#047857",
    "okbg": "#ecfdf5",
    "okborder": "#6ee7b7",
    "shieldbg": "#fffbeb",
    "shieldborder": "#d97706",
    "crel": "#0284c7",
    "caff": "#7c3aed",
    "clrn": "#0d9488",
    "cnov": "#d97706",
    "shadow": "0 8px 24px rgba(19,32,48,0.06)",
}


def _vars(palette: dict[str, str]) -> str:
    parts = [f"color-scheme:{palette['scheme']}"]
    for key, value in palette.items():
        if key != "scheme":
            parts.append(f"--if-{key}:{value}")
    return ";".join(parts)


_RULES = (
    "html,body,.stApp{background:var(--if-bg);color:var(--if-text);font:14px/1.55 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}"
    "[data-testid='stHeader']{background:transparent}"
    "[data-testid='stDecoration']{display:none}"
    ".block-container{max-width:1380px;padding-top:1.2rem;padding-bottom:2rem}"
    "[data-testid='stSidebar']{background:var(--if-side);border-right:1px solid var(--if-border)}"
    "[data-testid='stSidebar'] [data-testid='stSidebarContent']{padding:14px 12px}"
    ".stApp p,.stApp label,.stApp li,.stApp h1,.stApp h2,.stApp h3,[data-testid='stMarkdownContainer'],[data-testid='stText']{color:var(--if-text)}"
    "[data-testid='stText'],[data-testid='stText'] *{color:var(--if-text) !important}"
    "[data-testid='stCaptionContainer'],[data-testid='stCaptionContainer'] p{color:var(--if-muted);font-size:12px}"
    "[data-testid='stBottom'],[data-testid='stBottomBlockContainer']{background:var(--if-bg)}"
    "[data-testid='stToast']{background:var(--if-panel) !important;color:var(--if-text) !important;border:1px solid var(--if-border) !important;box-shadow:var(--if-shadow)}"
    "[data-testid='stToast'] p,[data-testid='stToast'] span,[data-testid='stToast'] button{color:var(--if-text) !important}"
    "[data-testid='stButtonGroup'] button{background:var(--if-button);color:var(--if-text);border-color:var(--if-border)}"
    "[data-testid='stButtonGroup'] button p{color:var(--if-text)}"
    "[data-testid='stButtonGroup'] button[data-testid='stBaseButton-segmented_controlActive'],[data-testid='stButtonGroup'] button[aria-pressed='true']{background:var(--if-accentbg) !important;color:var(--if-accent) !important;border-color:var(--if-accent) !important}"
    "[data-testid='stButtonGroup'] button[data-testid='stBaseButton-segmented_controlActive'] p,[data-testid='stButtonGroup'] button[aria-pressed='true'] p{color:var(--if-accent) !important}"
    ".stButton>button,.stDownloadButton>button,[data-testid='stPopover']>div>button{background:var(--if-button);border:1px solid var(--if-border);color:var(--if-text);border-radius:8px;font-weight:600}"
    ".stButton>button:hover,.stDownloadButton>button:hover,[data-testid='stPopover']>div>button:hover{border-color:var(--if-accent);color:var(--if-text);background:var(--if-panelhover)}"
    ".stButton>button[kind='primary'],.stDownloadButton>button[kind='primary']{background:var(--if-accent);border:1px solid var(--if-accent);color:var(--if-primary)}"
    ".stButton>button[kind='primary'] p,.stDownloadButton>button[kind='primary'] p{color:var(--if-primary)}"
    ".stButton>button:disabled,[data-testid='stButtonGroup'] button:disabled,[data-testid='stChatInput'] textarea:disabled{opacity:.42 !important;cursor:not-allowed !important}"
    "[data-baseweb='input']>div,[data-baseweb='select']>div,textarea,input{background:var(--if-field);border-color:var(--if-border);color:var(--if-text);border-radius:8px}"
    "[data-testid='stChatInput'],[data-testid='stChatInput']>div,[data-testid='stChatInput'] [data-baseweb='textarea'],[data-testid='stChatInput'] textarea{background:var(--if-field) !important;color:var(--if-text) !important;border-color:var(--if-borderstrong) !important;border-radius:12px}"
    "[data-testid='stChatInput'] textarea::placeholder{color:var(--if-muted) !important}"
    "[data-testid='stChatInputSubmitButton']{color:var(--if-accent) !important}"
    "[data-testid='stVerticalBlockBorderWrapper'][style*='border']{background:var(--if-panel);border-color:var(--if-border);border-radius:12px;box-shadow:var(--if-shadow)}"
    "[class*='st-key-ifcard_']{background:var(--if-panel);border:1px solid var(--if-border);border-radius:12px;padding:13px;min-height:132px;box-shadow:var(--if-shadow)}"
    "[class*='st-key-ifcard_']:hover{border-color:var(--if-accent);background:var(--if-panelhover)}"
    "[class*='st-key-ifcard_top_']{background:var(--if-panel);border:1px solid var(--if-accentborder);border-radius:12px;padding:13px;min-height:132px;box-shadow:0 4px 18px var(--if-accentbg)}"
    "[class*='st-key-ifcard_top_']:hover{border-color:var(--if-accent);background:var(--if-panelhover)}"
    ".if-top-pill{font-size:10px;font-weight:750;padding:2px 6px;border-radius:99px;background:var(--if-accentbg);color:var(--if-accent);border:1px solid var(--if-accentborder);margin-left:5px;white-space:nowrap}"
    ".if-reason{font-size:11.5px;color:var(--if-accent);font-weight:550;margin:4px 0 2px}"
    ".if-submeta{font-size:11px;color:var(--if-muted);margin-bottom:4px;font-variant-numeric:tabular-nums}"
    ".if-sparkbar{height:4px;border-radius:99px;background:var(--if-button);overflow:hidden;display:flex;width:100%;margin:4px 0 8px}"
    ".if-sparkbar span{height:100%;display:block}"
    ".if-hidden-bar{display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:var(--if-field);border:1px dashed var(--if-border);border-radius:9px;font-size:12px;color:var(--if-muted);margin:6px 0}"
    ".if-nav-badge{font-size:10px;padding:1px 6px;border-radius:99px;background:var(--if-okbg);color:var(--if-ok);border:1px solid rgba(52,211,153,.35)}"
    ".if-nav-dot{width:7px;height:7px;border-radius:50%;background:var(--if-warn);display:inline-block}"
    "[data-testid='stChatMessage']{background:transparent;padding:8px 4px}"
    "[data-testid='stChatMessage']:has([data-testid='stChatMessageAvatarUser']){background:var(--if-bubble);border:1px solid var(--if-bubbleborder);border-radius:14px 14px 4px 14px;padding:11px 15px;margin-left:14%}"
    "[data-testid='stChatMessage']:has([data-testid='stChatMessageAvatarAssistant']){background:var(--if-panel);border:1px solid var(--if-border);border-radius:14px 14px 14px 4px;padding:13px 16px;margin-right:6%}"
    "[data-testid='stCode'] pre,[data-testid='stCode'] code,code{background:var(--if-field);color:var(--if-text);border-color:var(--if-border)}"
    "button[data-baseweb='tab']{color:var(--if-muted);border-radius:8px 8px 0 0;font-weight:600}"
    "button[data-baseweb='tab'][aria-selected='true']{color:var(--if-accent);border-bottom-color:var(--if-accent)}"
    "[data-testid='stExpander']{background:var(--if-panel);border:1px solid var(--if-border);border-radius:10px}"
    "[data-testid='stTable'] table{width:100%;border-collapse:collapse;font-size:12.5px;background:var(--if-panel)}"
    "[data-testid='stTable'] th{color:var(--if-muted);border-bottom:1px solid var(--if-border);text-align:left;padding:9px 8px}"
    "[data-testid='stTable'] td{color:var(--if-text);border-bottom:1px solid var(--if-border);padding:9px 8px}"
    "[data-testid='stPageLink-NavLink']{color:var(--if-muted);border-radius:8px;padding:8px 10px;font-weight:550;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
    "[data-testid='stPageLink-NavLink'] p{color:var(--if-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
    "[data-testid='stPageLink-NavLink']:hover{background:var(--if-button);color:var(--if-text)}"
    ".if-dirty{background:var(--if-warnbg);border:1px solid var(--if-warnborder);color:var(--if-warn);border-radius:10px;padding:10px 14px;font-size:13px;font-weight:600;margin:10px 0}"
    ".if-brand-wrap{display:flex;align-items:center;gap:10px;padding:4px 8px 14px;border-bottom:1px solid var(--if-border);margin-bottom:8px}"
    ".if-brand-mark{width:32px;height:32px;border-radius:9px;background:var(--if-accentbg);border:1px solid var(--if-accentborder);color:var(--if-accent);display:grid;place-items:center;flex-shrink:0}"
    ".if-brand-title{font-size:18px;font-weight:800;letter-spacing:-.6px;line-height:1.1;color:var(--if-text)}"
    ".if-brand-sub{font-size:10px;letter-spacing:1.4px;color:var(--if-muted);font-weight:600}"
    ".if-accent{color:var(--if-accent)}"
    ".if-section{font-size:10px;letter-spacing:1.6px;color:var(--if-muted);padding:12px 10px 4px;font-weight:700;text-transform:uppercase}"
    ".if-nav{display:flex;align-items:center;justify-content:space-between;border-radius:8px;padding:9px 10px;font-weight:650;color:var(--if-muted);margin:2px 0}"
    ".if-nav.active{background:var(--if-accentbg);color:var(--if-accent)}"
    ".if-nav-code{font-size:10px;opacity:.7;font-family:ui-monospace,Consolas,monospace}"
    ".if-top{border-bottom:1px solid var(--if-border);padding-bottom:12px;margin-bottom:8px}"
    ".if-top small{color:var(--if-muted);font-size:11px;letter-spacing:.8px;display:block;font-weight:600}"
    ".if-top h1{margin:2px 0 0;font-size:clamp(19px,2.5vw,25px);font-weight:750;letter-spacing:-.5px;color:var(--if-text)}"
    ".if-panel{background:var(--if-panel);border:1px solid var(--if-border);border-radius:12px;padding:16px 18px;box-shadow:var(--if-shadow);margin:8px 0;overflow-wrap:anywhere}"
    ".if-panel-soft{background:var(--if-field);border:1px solid var(--if-border);border-radius:10px;padding:12px 14px;margin:8px 0;overflow-wrap:anywhere}"
    ".if-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}"
    ".if-bar-row{display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--if-muted);margin-top:4px}"
    ".if-bar-row b{color:var(--if-text);font-variant-numeric:tabular-nums}"
    ".if-msg-meta{display:flex;align-items:center;justify-content:space-between;font-size:11px;font-weight:700;letter-spacing:.4px;color:var(--if-accent);margin-bottom:4px}"
    ".if-msg-meta small{color:var(--if-muted);font-weight:500}"
    ".if-panel.active-model{border:2px solid var(--if-accent)}"
    ".if-panel small{color:var(--if-muted);font-size:12px}"
    ".if-panel h2,.if-panel h3{margin:4px 0 6px;color:var(--if-text)}"
    ".if-empty{background:var(--if-panel);border:1px solid var(--if-border);border-radius:12px;padding:24px;text-align:center;margin:12px 0;box-shadow:var(--if-shadow)}"
    ".if-metric,.if-score,[data-testid='stTable'] td,.if-badge,.if-stack-legend{font-variant-numeric:tabular-nums}"
    ".if-metric{font-size:24px;font-weight:750;letter-spacing:-.5px;margin:4px 0;color:var(--if-text);overflow-wrap:anywhere}"
    ".if-pill{border:1px solid var(--if-border);background:var(--if-field);border-radius:999px;padding:3px 10px;color:var(--if-muted);font-size:11.5px;font-weight:550;display:inline-block}"
    ".if-pill-accent{color:var(--if-accent);background:var(--if-accentbg);border-color:var(--if-accentborder)}"
    ".if-badge{display:inline-block;font-size:11px;font-weight:650;border-radius:999px;padding:2px 8px;border:1px solid transparent;margin-bottom:6px}"
    ".if-intent-clarify{color:#38bdf8;background:rgba(56,189,248,.12);border-color:rgba(56,189,248,.3)}"
    ".if-intent-practice{color:#34d399;background:rgba(52,211,153,.12);border-color:rgba(52,211,153,.3)}"
    ".if-intent-compare{color:#a78bfa;background:rgba(167,139,250,.12);border-color:rgba(167,139,250,.3)}"
    ".if-intent-summarize{color:#fbbf24;background:rgba(251,191,36,.12);border-color:rgba(251,191,36,.3)}"
    ".if-intent-expand{color:#60a5fa;background:rgba(96,165,250,.12);border-color:rgba(96,165,250,.3)}"
    ".if-intent-verify{color:#2dd4bf;background:rgba(45,212,191,.12);border-color:rgba(45,212,191,.3)}"
    ".if-intent-next_step{color:#fb923c;background:rgba(251,146,60,.12);border-color:rgba(251,146,60,.3)}"
    ".if-intent-alternative{color:#f472b6;background:rgba(244,114,182,.12);border-color:rgba(244,114,182,.3)}"
    ".if-intent-transform{color:#818cf8;background:rgba(129,140,248,.12);border-color:rgba(129,140,248,.3)}"
    ".if-intent-debug{color:#f87171;background:rgba(248,113,113,.12);border-color:rgba(248,113,113,.3)}"
    ".if-intent-optimize{color:#4ade80;background:rgba(74,222,128,.12);border-color:rgba(74,222,128,.3)}"
    ".if-intent-code_example{color:#22d3ee;background:rgba(34,211,238,.12);border-color:rgba(34,211,238,.3)}"
    ".if-intent-architecture{color:#c084fc;background:rgba(192,132,252,.12);border-color:rgba(192,132,252,.3)}"
    ".if-intent-tradeoff{color:#facc15;background:rgba(250,204,21,.12);border-color:rgba(250,204,21,.3)}"
    ".if-intent-edge_cases{color:#fb7185;background:rgba(251,113,133,.12);border-color:rgba(251,113,133,.3)}"
    ".if-intent-test_cases{color:#34d399;background:rgba(52,211,153,.12);border-color:rgba(52,211,153,.3)}"
    ".if-intent-security{color:#f97316;background:rgba(249,115,22,.12);border-color:rgba(249,115,22,.3)}"
    ".if-intent-step_by_step{color:#38bdf8;background:rgba(56,189,248,.12);border-color:rgba(56,189,248,.3)}"
    ".if-intent-deep_dive{color:#818cf8;background:rgba(129,140,248,.12);border-color:rgba(129,140,248,.3)}"
    ".if-intent-real_world{color:#2dd4bf;background:rgba(45,212,191,.12);border-color:rgba(45,212,191,.3)}"
    ".if-intent-analogy{color:#e879f9;background:rgba(232,121,249,.12);border-color:rgba(232,121,249,.3)}"
    ".if-intent-checklist{color:#a3e635;background:rgba(163,230,53,.12);border-color:rgba(163,230,53,.3)}"
    ".if-intent-troubleshoot{color:#ef4444;background:rgba(239,68,68,.12);border-color:rgba(239,68,68,.3)}"
    ".if-intent-refactor{color:#60a5fa;background:rgba(96,165,250,.12);border-color:rgba(96,165,250,.3)}"
    ".if-bar{height:7px;border-radius:99px;background:var(--if-button);overflow:hidden;margin:6px 0 10px}"
    ".if-bar i{display:block;height:100%;background:var(--if-accent);border-radius:99px}"
    ".if-stack{height:12px;border-radius:99px;background:var(--if-button);border:1px solid var(--if-border);overflow:hidden;display:flex;margin:8px 0}"
    ".if-stack i{display:block;height:100%}"
    ".if-stack.over i{background:var(--if-danger) !important}"
    ".if-legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--if-muted);margin:6px 0 8px}"
    ".if-legend-item{display:inline-flex;align-items:center;gap:6px}"
    ".if-legend-dot{width:9px;height:9px;border-radius:50%;display:inline-block}"
    ".if-alert-ok,.if-alert-danger{padding:9px 12px;border-radius:8px;font-size:12.5px;font-weight:550;margin:8px 0}"
    ".if-alert-ok{background:var(--if-okbg);border:1px solid rgba(52,211,153,.3);color:var(--if-ok)}"
    ".if-alert-danger{background:var(--if-dangerbg);border:1px solid rgba(248,113,113,.35);color:var(--if-danger)}"
    ".if-psec{background:var(--if-field);border:1px solid var(--if-border);border-left:3px solid var(--if-accent);border-radius:8px;padding:11px 13px;margin:8px 0}"
    ".if-psec-shield{background:var(--if-shieldbg);border:1px solid var(--if-shieldborder);border-left:4px solid var(--if-warn);border-radius:8px;padding:11px 13px;margin:8px 0}"
    ".if-psec-shield .if-psec-title{color:var(--if-warn)}"
    ".if-psec-title{font-size:11px;letter-spacing:1px;font-weight:750;color:var(--if-accent);margin-bottom:6px;text-transform:uppercase}"
    ".if-psec-body{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.55 ui-monospace,Consolas,monospace;color:var(--if-text)}"
    ".if-b4-wrap{font-variant-numeric:tabular-nums}"
    ".if-b4-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--if-muted);margin-bottom:6px}"
    ".if-b4-head b{color:var(--if-text)}"
    ".if-b4-bar{height:13px;border-radius:99px;background:var(--if-button);border:1px solid var(--if-border);overflow:hidden;display:flex;gap:1px;margin:6px 0 8px}"
    ".if-b4-bar i{display:block;height:100%}"
    ".if-b4-legend{display:flex;flex-wrap:wrap;gap:8px 14px;font-size:11.5px;color:var(--if-muted);font-variant-numeric:tabular-nums}"
    ".if-b4-item{display:inline-flex;align-items:center;gap:5px}"
    ".if-b4-item b{color:var(--if-text);font-variant-numeric:tabular-nums}"
    ".if-b4-dot{width:9px;height:9px;border-radius:3px;display:inline-block;flex-shrink:0}"
    ".if-fid-meter{font-variant-numeric:tabular-nums}"
    ".if-fid-bar{height:7px;border-radius:99px;background:var(--if-button);border:1px solid var(--if-border);overflow:hidden;margin:6px 0 8px}"
    ".if-fid-bar i{display:block;height:100%;border-radius:99px}"
    ".if-fid-ok,.if-fid-warn,.if-fid-drop{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;padding:2px 9px;border-radius:999px;font-variant-numeric:tabular-nums;white-space:nowrap}"
    ".if-fid-ok{background:var(--if-okbg);color:var(--if-ok);border:1px solid var(--if-okborder)}"
    ".if-fid-warn{background:var(--if-warnbg);color:var(--if-warn);border:1px solid var(--if-warnborder)}"
    ".if-fid-drop{background:var(--if-dangerbg);color:var(--if-danger);border:1px solid var(--if-dangerborder)}"
    ".if-fid-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:7px;font-size:11.5px;font-weight:600;background:var(--if-field);color:var(--if-text);border:1px solid var(--if-borderstrong);font-family:ui-monospace,Consolas,monospace;max-width:100%;overflow-wrap:anywhere}"
    ".if-fid-chip.if-fid-drop{background:var(--if-dangerbg);color:var(--if-danger);border-color:var(--if-dangerborder);border-radius:7px;white-space:normal}"
    ".if-fid-chip.if-fid-ok{background:var(--if-okbg);color:var(--if-ok);border-color:var(--if-okborder);border-radius:7px;white-space:normal}"
    ".if-fid-chip.if-fid-warn{background:var(--if-warnbg);color:var(--if-warn);border-color:var(--if-warnborder);border-radius:7px;white-space:normal}"
    ".if-pin-pill{display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:750;padding:2px 8px;border-radius:999px;background:var(--if-warnbg);color:var(--if-warn);border:1px solid var(--if-warnborder);margin-left:6px;letter-spacing:.2px;white-space:nowrap}"
    ".if-tag-in,.if-tag-out,.if-tag-comp{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;white-space:nowrap}"
    ".if-tag-in{background:var(--if-okbg);color:var(--if-ok);border:1px solid var(--if-okborder)}"
    ".if-tag-out{background:var(--if-dangerbg);color:var(--if-danger);border:1px solid var(--if-dangerborder)}"
    ".if-tag-comp{background:var(--if-warnbg);color:var(--if-warn);border:1px solid var(--if-warnborder)}"
    ".if-line{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--if-border);flex-wrap:wrap}"
    ".if-line:last-child{border-bottom:0}"
    ".if-line small{color:var(--if-muted);font-size:12px}"
    ".if-arrow{text-align:center;color:var(--if-accent);font-weight:650;padding:8px 0}"
    ".if-footer{margin-top:24px;padding:16px 0;color:var(--if-muted);font-size:11.5px;border-top:1px solid var(--if-border)}"
)


def theme_css(mode: str) -> str:
    """Return a single-line <style> block for dark, light, or auto theme."""
    chosen = mode if mode in ("dark", "light", "auto") else "dark"
    if chosen == "light":
        root = f":root{{{_vars(LIGHT)}}}"
    elif chosen == "auto":
        root = f":root{{{_vars(DARK)}}}@media (prefers-color-scheme: light){{:root{{{_vars(LIGHT)}}}}}"
    else:
        root = f":root{{{_vars(DARK)}}}"
    return f"<style>{root}{_RULES}</style>"
