"""IntentFlow — Local LLM Studio (multi-page Streamlit UI backed by local /v1 API)."""
from __future__ import annotations

import streamlit as st
from backend.client import LocalAPIError
from frontend.common import api, html, init_state
from frontend.formatting import backend_mode, model_display_name, safe_html
from frontend.theme import theme_css

st.set_page_config(
    page_title="IntentFlow — Local LLM Studio",
    layout="wide",
    initial_sidebar_state="expanded",
)
init_state()
html(theme_css(st.session_state.theme_pref))

client = api()

api_ok = True
api_error = ""
health = None
live_config: dict = {}
conversations: list[dict] = []
data = None

try:
    health = client.call("GET", "/v1/health")
    live_config = client.call("GET", "/v1/config")
    conversations = client.call("GET", "/v1/conversations")
except LocalAPIError as exc:
    api_ok = False
    api_error = str(exc)

choices = [c["id"] for c in conversations]
if st.session_state.cid not in choices:
    st.session_state.cid = choices[0] if choices else None

if api_ok and st.session_state.cid is not None:
    try:
        data = client.call("GET", f"/v1/conversations/{st.session_state.cid}")
    except LocalAPIError as exc:
        api_ok = False
        api_error = str(exc)

st.session_state["view"] = {
    "api_ok": api_ok,
    "api_error": api_error,
    "health": health,
    "config": live_config,
    "conversations": conversations,
    "cid": st.session_state.cid,
    "data": data,
}

WORKSPACE_PAGES = [
    ("P01", "Akıllı sohbet", st.Page("views/chat.py", title="Akıllı sohbet", url_path="sohbet", default=True)),
    ("P02", "Bağlam ve niyet", st.Page("views/context.py", title="Bağlam ve niyet", url_path="baglam")),
    ("P03", "Öneri laboratuvarı", st.Page("views/suggestions.py", title="Öneri laboratuvarı", url_path="oneri")),
    ("P04", "Prompt laboratuvarı", st.Page("views/prompt.py", title="Prompt laboratuvarı", url_path="prompt")),
    ("P05", "Davranışsal bellek", st.Page("views/memory.py", title="Davranışsal bellek", url_path="bellek")),
]
SYSTEM_PAGES = [
    ("P06", "Sistem ve performans", st.Page("views/system.py", title="Sistem ve performans", url_path="sistem")),
    ("P07", "Model yöneticisi", st.Page("views/model.py", title="Model yöneticisi", url_path="model")),
    ("P08", "Gelişmiş ayarlar", st.Page("views/settings.py", title="Gelişmiş ayarlar", url_path="ayarlar")),
]

all_pages = [p for _, _, p in WORKSPACE_PAGES + SYSTEM_PAGES]
pg = st.navigation(all_pages, position="hidden")

_CUBE_SVG = (
    "<svg width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='currentColor' "
    "stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>"
    "<polygon points='12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5 12 2'/>"
    "<line x1='12' y1='22' x2='12' y2='15.5'/>"
    "<polyline points='22 8.5 12 15.5 2 8.5'/></svg>"
)

with st.sidebar:
    html(
        f"<div class='if-brand-wrap'><div class='if-brand-mark'>{_CUBE_SVG}</div>"
        "<div><div class='if-brand-title'>IntentFlow</div>"
        "<div class='if-brand-sub'>LOCAL LLM STUDIO</div></div></div>"
    )
    html("<div class='if-section'>Workspace</div>")
    for code, label, page in WORKSPACE_PAGES:
        if pg.url_path == page.url_path:
            html(f"<div class='if-nav active'><span>{safe_html(label)}</span><span class='if-nav-code'>{code}</span></div>")
        else:
            st.page_link(page, label=f"{label} ({code})")

    html("<div class='if-section'>System</div>")
    for code, label, page in SYSTEM_PAGES:
        if pg.url_path == page.url_path:
            html(f"<div class='if-nav active'><span>{safe_html(label)}</span><span class='if-nav-code'>{code}</span></div>")
        else:
            st.page_link(page, label=f"{label} ({code})")

    if choices:
        conv_map = {c["id"]: c for c in conversations}

        def _fmt_conv(cid: str) -> str:
            row = conv_map.get(cid, {})
            ts = str(row.get("created_at", ""))[:16].replace("T", " ")
            return f"{ts} · {cid[:8]}" if ts else cid[:8]

        chosen = st.selectbox(
            "Konuşma",
            choices,
            index=choices.index(st.session_state.cid),
            format_func=_fmt_conv,
            disabled=st.session_state.pending is not None,
        )
        if chosen != st.session_state.cid:
            st.session_state.cid = chosen
            st.rerun()

    m_name = model_display_name(live_config, health) if api_ok else "-"
    provider_lbl = str(live_config.get("MODEL_PROVIDER", "")).upper() if api_ok else "-"
    mode_lbl = backend_mode(live_config) if api_ok else "-"
    if not api_ok:
        status_label = "API erişilemiyor"
    elif live_config.get("model_loaded"):
        status_label = "Yüklü ve hazır"
    else:
        status_label = str(live_config.get("model_error") or "Model yüklü değil")
    html(
        "<div class='if-panel'><small>SEÇİLİ PROFİL</small>"
        f"<h3>{safe_html(m_name)}</h3>"
        f"<small>{safe_html(provider_lbl)} · {safe_html(mode_lbl)} · {safe_html(status_label)}</small></div>"
    )
    st.page_link(SYSTEM_PAGES[1][2], label="Model yöneticisine git")
    st.caption("Python · FastAPI · SQLite · Streamlit")

pg.run()
