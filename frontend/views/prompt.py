"""P04 · Prompt genişletme laboratuvarı (M05)."""
from __future__ import annotations

import streamlit as st
from frontend.common import active_config, footer, html, load_export, page_header, require_conversation, tiles
from frontend.formatting import dash, latest_expanded, parse_prompt_sections, safe_html, short_hash

page_header("P04 · M05", "Prompt genişletme laboratuvarı")
cid, _ = require_conversation()
cfg = active_config()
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
        st.text(dash(user_query))

    html("<div class='if-arrow'>↓ Dynamic Prompt Expansion ↓</div>")

    with st.container(border=True):
        template_ver = dash(expanded.get("template_version"))
        h_left, h_right = st.columns([3, 1.4], vertical_alignment="center")
        with h_left:
            st.subheader(f"Genişletilmiş prompt · {template_ver}")
        with h_right:
            mode = st.segmented_control(
                "Görünüm",
                ["Yapılandırılmış", "Ham"],
                default="Yapılandırılmış",
                key="p04_view_mode",
                label_visibility="collapsed",
            )
        prompt_text = expanded.get("text", "")
        if mode == "Ham":
            st.code(prompt_text or "-", language=None, wrap_lines=True)
        else:
            sections = parse_prompt_sections(prompt_text)
            c1, c2 = st.columns(2)
            for idx, (title, body) in enumerate(sections):
                target_col = c1 if idx % 2 == 0 else c2
                with target_col:
                    html(
                        "<div class='if-psec'>"
                        f"<div class='if-psec-title'>{safe_html(title)}</div>"
                        f"<div class='if-psec-body'>{safe_html(body)}</div>"
                        "</div>"
                    )
        st.caption(
            f"{dash(expanded.get('token_count'))} token · "
            f"prompt {short_hash(expanded.get('prompt_hash', ''))} · "
            f"şablon {short_hash(expanded.get('template_hash', ''))}"
        )
        if st.button("Sohbete dön"):
            st.switch_page("views/chat.py")

tiles([
    ("Token sınırı", cfg.get("MAX_PROMPT_TOKENS"), "Aktif yapılandırma"),
    ("Token sayısı", expanded.get("token_count") if expanded else "-", "Son genişletme"),
    ("Şablon", expanded.get("template_version") if expanded else "-", "M05"),
])

footer()
