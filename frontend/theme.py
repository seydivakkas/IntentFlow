"""Studio dark/light/auto CSS theme for the local Streamlit UI (no external assets)."""
from __future__ import annotations

DARK = {
    "scheme": "dark",
    "bg": "#0b1019",
    "side": "#111a28",
    "panel": "#141e2c",
    "field": "#0e1724",
    "border": "#2a374b",
    "text": "#e1e8f1",
    "muted": "#a0b0c4",
    "accent": "#5eead4",
    "accentbg": "#173d40",
    "button": "#1d2a3b",
    "primary": "#103b35",
    "warn": "#e8d7a7",
    "warnbg": "#282519",
    "warnborder": "#50452b",
    "bubble": "#27394c",
    "shadow": "0 12px 35px #0002",
}

LIGHT = {
    "scheme": "light",
    "bg": "#f5f7fb",
    "side": "#ffffff",
    "panel": "#ffffff",
    "field": "#f5f7fb",
    "border": "#d9e1eb",
    "text": "#172334",
    "muted": "#52657a",
    "accent": "#08776c",
    "accentbg": "#dcf5ef",
    "button": "#edf2f7",
    "primary": "#ffffff",
    "warn": "#725414",
    "warnbg": "#fff8e7",
    "warnborder": "#e9d5a3",
    "bubble": "#e2ecf8",
    "shadow": "0 10px 30px #2d476510",
}


def _vars(palette: dict[str, str]) -> str:
    parts = [f"color-scheme:{palette['scheme']}"]
    for key, value in palette.items():
        if key != "scheme":
            parts.append(f"--if-{key}:{value}")
    return ";".join(parts)


_RULES = (
    "html,body,.stApp{background:var(--if-bg);color:var(--if-text);font:14px/1.55 system-ui,-apple-system,'Segoe UI',sans-serif}"
    "[data-testid='stHeader']{background:transparent}"
    "[data-testid='stDecoration']{display:none}"
    ".block-container{max-width:1300px;padding-top:1.5rem;padding-bottom:2rem}"
    "[data-testid='stSidebar']{background:var(--if-side);border-right:1px solid var(--if-border);min-width:250px;max-width:270px}"
    "[data-testid='stSidebar'] [data-testid='stSidebarContent']{padding:16px 12px}"
    ".stApp p,.stApp label,.stApp li,.stApp h1,.stApp h2,.stApp h3,[data-testid='stMarkdownContainer'],[data-testid='stText']{color:var(--if-text)}"
    "[data-testid='stText'],[data-testid='stText'] *{color:var(--if-text) !important}"
    "[data-testid='stCaptionContainer'],[data-testid='stCaptionContainer'] p{color:var(--if-muted);font-size:12px}"
    "[data-testid='stBottom'],[data-testid='stBottomBlockContainer']{background:var(--if-bg)}"
    "[data-testid='stButtonGroup'] button{background:var(--if-button);color:var(--if-text);border-color:var(--if-border)}"
    "[data-testid='stButtonGroup'] button p{color:var(--if-text)}"
    "[data-testid='stButtonGroup'] button[data-testid='stBaseButton-segmented_controlActive'],[data-testid='stButtonGroup'] button[aria-pressed='true']{background:var(--if-accentbg) !important;color:var(--if-accent) !important;border-color:var(--if-accent) !important}"
    "[data-testid='stButtonGroup'] button[data-testid='stBaseButton-segmented_controlActive'] p,[data-testid='stButtonGroup'] button[aria-pressed='true'] p{color:var(--if-accent) !important}"
    ".stButton>button,.stDownloadButton>button,[data-testid='stPopover']>div>button{background:var(--if-button);border:1px solid var(--if-border);color:var(--if-text);border-radius:8px;font-weight:650}"
    ".stButton>button:hover,.stDownloadButton>button:hover,[data-testid='stPopover']>div>button:hover{border-color:var(--if-accent);color:var(--if-text)}"
    ".stButton>button[kind='primary'],.stDownloadButton>button[kind='primary']{background:var(--if-accent);border:1px solid var(--if-accent);color:var(--if-primary)}"
    ".stButton>button[kind='primary'] p,.stDownloadButton>button[kind='primary'] p{color:var(--if-primary)}"
    "[data-baseweb='input']>div,[data-baseweb='select']>div,textarea,input,[data-testid='stChatInput']{background:var(--if-field);border-color:var(--if-border);color:var(--if-text);border-radius:8px}"
    "[data-testid='stChatInput'],[data-testid='stChatInput']>div,[data-testid='stChatInput'] [data-baseweb='textarea'],[data-testid='stChatInput'] textarea{background:var(--if-field) !important;color:var(--if-text) !important;border-color:var(--if-border) !important}"
    "[data-testid='stChatInput'] textarea::placeholder{color:var(--if-muted) !important}"
    "[data-testid='stChatInputSubmitButton']{color:var(--if-accent) !important}"
    "[data-testid='stVerticalBlockBorderWrapper'][style*='border']{background:var(--if-panel);border-color:var(--if-border);border-radius:12px;box-shadow:var(--if-shadow)}"
    "[class*='st-key-ifcard_']{background:var(--if-accentbg);border:1px solid var(--if-border);border-radius:10px;padding:15px;min-height:125px}"
    "[class*='st-key-ifcard_']:hover{border-color:var(--if-accent)}"
    "[data-testid='stChatMessage']{background:transparent;padding:8px 4px}"
    "[data-testid='stChatMessage']:has([data-testid='stChatMessageAvatarUser']){background:var(--if-bubble);border-radius:14px 14px 4px 14px;padding:12px 16px;margin-left:10%}"
    "[data-testid='stCode'] pre,[data-testid='stCode'] code,code{background:var(--if-field);color:var(--if-text);border-color:var(--if-border)}"
    "button[data-baseweb='tab']{color:var(--if-muted);border-radius:8px 8px 0 0}"
    "button[data-baseweb='tab'][aria-selected='true']{color:var(--if-accent);border-bottom-color:var(--if-accent)}"
    "[data-testid='stExpander']{background:var(--if-panel);border:1px solid var(--if-border);border-radius:10px}"
    "[data-testid='stTable'] table{width:100%;border-collapse:collapse;font-size:12px;background:var(--if-panel)}"
    "[data-testid='stTable'] th{color:var(--if-muted);border-bottom:1px solid var(--if-border);text-align:left;padding:10px 6px}"
    "[data-testid='stTable'] td{color:var(--if-text);border-bottom:1px solid var(--if-border);padding:10px 6px}"
    "[data-testid='stPageLink-NavLink']{color:var(--if-muted);border-radius:8px;padding:9px 10px;font-weight:550;text-decoration:none}"
    "[data-testid='stPageLink-NavLink'] p{color:var(--if-muted)}"
    "[data-testid='stPageLink-NavLink']:hover{background:var(--if-button);color:var(--if-text)}"
    ".if-brand{font-size:26px;font-weight:800;letter-spacing:-1.3px;padding:3px 9px 14px;line-height:1.15}"
    ".if-brand small{font-size:11px;font-weight:500;letter-spacing:1.2px;color:var(--if-muted)}"
    ".if-accent{color:var(--if-accent)}"
    ".if-section{font-size:10px;letter-spacing:1.8px;color:var(--if-muted);padding:14px 10px 4px;font-weight:600}"
    ".if-nav{border-radius:8px;padding:10px 10px;font-weight:600;color:var(--if-muted);margin:2px 0}"
    ".if-nav.active{background:var(--if-accentbg);color:var(--if-accent)}"
    ".if-top{border-bottom:1px solid var(--if-border);padding-bottom:14px;margin-bottom:8px}"
    ".if-top small{color:var(--if-muted);font-size:11px;letter-spacing:1.2px;display:block}"
    ".if-top h1{margin:2px 0 0;font-size:clamp(21px,3vw,30px);letter-spacing:-.8px;color:var(--if-text)}"
    ".if-panel{background:var(--if-panel);border:1px solid var(--if-border);border-radius:12px;padding:16px 18px;box-shadow:var(--if-shadow);margin:8px 0;overflow-wrap:anywhere}"
    ".if-panel.active-model{border:2px solid var(--if-accent)}"
    ".if-panel small{color:var(--if-muted);font-size:12px}"
    ".if-panel h2,.if-panel h3{margin:4px 0 6px;color:var(--if-text)}"
    ".if-metric,.if-score,[data-testid='stTable'] td,.if-badge,.if-stack-legend{font-variant-numeric:tabular-nums}"
    ".if-metric{font-size:25px;font-weight:700;letter-spacing:-.6px;margin:5px 0;color:var(--if-text);overflow-wrap:anywhere}"
    ".if-pill{border:1px solid var(--if-border);border-radius:20px;padding:4px 10px;color:var(--if-muted);font-size:11px;display:inline-block}"
    ".if-badge{display:inline-block;font-size:11px;font-weight:600;border-radius:999px;padding:2px 8px;border:1px solid var(--if-border);margin-bottom:6px}"
    ".if-intent-clarify{background:rgba(56,189,248,.16);color:#38bdf8;border-color:rgba(56,189,248,.4)}"
    ".if-intent-practice{background:rgba(94,234,212,.16);color:var(--if-accent);border-color:rgba(94,234,212,.45)}"
    ".if-intent-compare{background:rgba(167,139,250,.16);color:#a78bfa;border-color:rgba(167,139,250,.4)}"
    ".if-intent-summarize{background:rgba(251,191,36,.16);color:#d97706;border-color:rgba(251,191,36,.4)}"
    ".if-intent-expand{background:rgba(96,165,250,.16);color:#60a5fa;border-color:rgba(96,165,250,.4)}"
    ".if-intent-verify{background:rgba(52,211,153,.16);color:#10b981;border-color:rgba(52,211,153,.4)}"
    ".if-intent-next_step{background:rgba(244,114,182,.16);color:#ec4899;border-color:rgba(244,114,182,.4)}"
    ".if-intent-alternative{background:rgba(251,146,60,.16);color:#f97316;border-color:rgba(251,146,60,.4)}"
    ".if-intent-transform{background:rgba(45,212,191,.16);color:#14b8a6;border-color:rgba(45,212,191,.4)}"
    ".if-notice{background:var(--if-warnbg);border:1px solid var(--if-warnborder);color:var(--if-warn);padding:11px 14px;border-radius:8px;font-size:12px;margin:6px 0 14px}"
    ".if-bar{height:7px;border-radius:9px;background:var(--if-button);overflow:hidden;margin:6px 0 10px}"
    ".if-bar i{display:block;height:100%;background:var(--if-accent);border-radius:8px}"
    ".if-stack{height:10px;border-radius:9px;background:var(--if-button);overflow:hidden;display:flex;margin:6px 0}"
    ".if-stack-a{height:100%;background:var(--if-accent)}"
    ".if-stack-b{height:100%;background:var(--if-muted);opacity:.65}"
    ".if-stack.over .if-stack-a,.if-stack.over .if-stack-b{background:var(--if-warn);opacity:1}"
    ".if-stack-legend{display:flex;justify-content:space-between;gap:10px;font-size:12px;color:var(--if-muted);flex-wrap:wrap;margin-bottom:8px}"
    ".if-psec{background:var(--if-field);border:1px solid var(--if-border);border-radius:10px;padding:12px 14px;margin:8px 0}"
    ".if-psec-title{font-size:11px;letter-spacing:1.2px;font-weight:700;color:var(--if-accent);margin-bottom:6px}"
    ".if-psec-body{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.6 ui-monospace,Consolas,monospace;color:var(--if-text)}"
    ".if-line{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--if-border);flex-wrap:wrap}"
    ".if-line:last-child{border-bottom:0}"
    ".if-line small{color:var(--if-muted);font-size:12px}"
    ".if-arrow{text-align:center;color:var(--if-accent);font-weight:650;padding:8px 0}"
    ".if-footer{margin-top:24px;padding:16px 0;color:var(--if-muted);font-size:11px;border-top:1px solid var(--if-border)}"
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
