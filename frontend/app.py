"""IntentFlow — Local LLM Studio (multi-page Streamlit UI backed by local /v1 API)."""
from __future__ import annotations

import streamlit as st
from backend.client import LocalAPIError
from frontend.common import api, html, init_state, settings
from frontend.formatting import backend_mode, safe_html
from frontend.theme import theme_css

st.set_page_config(
    page_title="IntentFlow — Local LLM Studio",
    layout="wide",
    initial_sidebar_state="expanded",
)
init_state()
html(theme_css(st.session_state.theme_pref))

cfg = settings()
client = api()

api_ok = True
api_error = ""
health = None
conversations: list[dict] = []
data = None

try:
    health = client.call("GET", "/v1/health")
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
    "conversations": conversations,
    "cid": st.session_state.cid,
    "data": data,
}

WORKSPACE_PAGES = [
    ("◫\u3000Akıllı sohbet", st.Page("views/chat.py", title="Akıllı sohbet", url_path="sohbet", default=True)),
    ("◎\u3000Bağlam ve niyet", st.Page("views/context.py", title="Bağlam ve niyet", url_path="baglam")),
    ("≋\u3000Öneri laboratuvarı", st.Page("views/suggestions.py", title="Öneri laboratuvarı", url_path="oneri")),
    ("⌘\u3000Prompt laboratuvarı", st.Page("views/prompt.py", title="Prompt laboratuvarı", url_path="prompt")),
    ("◇\u3000Davranışsal bellek", st.Page("views/memory.py", title="Davranışsal bellek", url_path="bellek")),
]
SYSTEM_PAGES = [
    ("▥\u3000Sistem ve performans", st.Page("views/system.py", title="Sistem ve performans", url_path="sistem")),
    ("▣\u3000Model yöneticisi", st.Page("views/model.py", title="Model yöneticisi", url_path="model")),
    ("⚙\u3000Gelişmiş ayarlar", st.Page("views/settings.py", title="Gelişmiş ayarlar", url_path="ayarlar")),
]

all_pages = [p for _, p in WORKSPACE_PAGES + SYSTEM_PAGES]
pg = st.navigation(all_pages, position="hidden")

with st.sidebar:
    html(
        "<div class='if-brand'><span class='if-accent'>◈</span> IntentFlow"
        "<br><small>ADAPTIVE LLM STUDIO</small></div>"
    )
    html("<div class='if-section'>WORKSPACE</div>")
    for label, page in WORKSPACE_PAGES:
        if pg.url_path == page.url_path:
            html(f"<div class='if-nav active'>{safe_html(label)}</div>")
        else:
            st.page_link(page, label=label)

    html("<div class='if-section'>SYSTEM</div>")
    for label, page in SYSTEM_PAGES:
        if pg.url_path == page.url_path:
            html(f"<div class='if-nav active'>{safe_html(label)}</div>")
        else:
            st.page_link(page, label=label)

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

    status_label = "Hazır" if api_ok else "Erişilemiyor"
    html(
        "<div class='if-panel'><small>SEÇİLİ PROFİL</small>"
        "<h3>Qwen3.5-2B</h3>"
        f"<small>{safe_html(backend_mode(cfg))} · GGUF · {safe_html(status_label)}</small></div>"
    )
    st.page_link(SYSTEM_PAGES[1][1], label="Model ayrıntıları")
    st.caption("Python · FastAPI · SQLite · Streamlit")

pg.run()
