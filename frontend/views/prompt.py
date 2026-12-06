"""P04 · Prompt genişletme laboratuvarı (M05)."""
from __future__ import annotations

import streamlit as st
from frontend.common import footer, html, load_export, page_header, require_conversation, settings, tiles
from frontend.formatting import latest_expanded, short_hash

page_header("P04 · M05", "Prompt genişletme laboratuvarı")
cid, _ = require_conversation()
cfg = settings()
export = load_export(cid)

turn, expanded = latest_expanded(export)

if not expanded:
    with st.container(border=True):
        st.write("Henüz bir öneri çalıştırılmadı.")
        if st.button("Sohbete git"):
            st.switch_page("views/chat.py")
else:
    user_query = ""
    for msg in (turn or {}).get("messages") or []:
        if msg.get("role") == "user":
            user_query = msg.get("content", "")
            break
    with st.container(border=True):
        st.caption("KISA SORGU")
        st.text(user_query or "—")

    html("<div class='if-arrow'>↓ Dynamic Prompt Expansion ↓</div>")

    with st.container(border=True):
        template_ver = expanded.get("template_version", "expand.v1")
        st.subheader(f"Genişletilmiş prompt · {template_ver}")
        st.code(expanded.get("text", ""), language=None, wrap_lines=True)
        st.caption(
            f"{expanded.get('token_count', '—')} token · "
            f"prompt {short_hash(expanded.get('prompt_hash', ''))} · "
            f"şablon {short_hash(expanded.get('template_hash', ''))}"
        )
        if st.button("Sohbete dön"):
            st.switch_page("views/chat.py")

tiles([
    ("Token sınırı", cfg.MAX_PROMPT_TOKENS, "Yapılandırma"),
    ("Token sayısı", expanded.get("token_count", "—") if expanded else "—", "Son genişletme"),
    ("Şablon", expanded.get("template_version", "expand.v1") if expanded else "expand.v1", "M05"),
])

footer()
