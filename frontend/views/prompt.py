"""P04 · Prompt genişletme laboratuvarı (M05)."""
from __future__ import annotations

from uuid import uuid4
import streamlit as st
from frontend.common import active_config, footer, html, load_export, page_header, pill, require_conversation, submit, tiles
from frontend.formatting import dash, latest_expanded, parse_prompt_sections, safe_html, short_hash

page_header("P04 · M05", "Prompt genişletme laboratuvarı")
cid, _ = require_conversation()
cfg = active_config()
export = load_export(cid)
busy = st.session_state.pending is not None

turn, executed_expanded = latest_expanded(export)
preview_obj = st.session_state.get("preview_prompt")
preview_expanded = (preview_obj or {}).get("expanded_prompt") if isinstance(preview_obj, dict) else None

showing_preview = False
if preview_expanded and executed_expanded:
    src = st.segmented_control(
        "Kaynak",
        ["Önizlenen aday", "Son çalıştırılan"],
        default="Önizlenen aday",
        key="p04_source_mode",
        label_visibility="collapsed",
    )
    showing_preview = src != "Son çalıştırılan"
elif preview_expanded:
    showing_preview = True

expanded = preview_expanded if showing_preview else executed_expanded

if not expanded:
    with st.container(border=True):
        st.write("Henüz bir öneri çalıştırılmadı veya önizlenmedi.")
        if st.button("Sohbete git"):
            st.switch_page("views/chat.py")
else:
    if showing_preview:
        user_query = str(preview_obj.get("label", ""))
    else:
        user_query = ""
        for msg in (turn or {}).get("messages") or []:
            if msg.get("role") == "user":
                user_query = msg.get("content", "")
                break

    with st.container(border=True):
        if showing_preview:
            pill("Önizleme (çalıştırılmadı)", accent=True)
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
        if showing_preview:
            b1, b2, b3 = st.columns([1.8, 1.2, 1])
            if b1.button("Bu öneriyi şimdi çalıştır", type="primary", disabled=busy, use_container_width=True):
                sid = preview_obj["suggestion_id"]
                st.session_state.preview_prompt = None
                submit(
                    "POST",
                    f"/v1/conversations/{cid}/suggestions/{sid}/execute",
                    {"request_key": uuid4().hex},
                    after_page="views/chat.py",
                )
            if b2.button("Önizlemeyi temizle", use_container_width=True):
                st.session_state.preview_prompt = None
                st.rerun()
            if b3.button("Sohbete dön", use_container_width=True):
                st.switch_page("views/chat.py")
        else:
            if st.button("Sohbete dön"):
                st.switch_page("views/chat.py")

tiles([
    ("Token sınırı", cfg.get("MAX_PROMPT_TOKENS"), "Aktif yapılandırma"),
    ("Token sayısı", expanded.get("token_count") if expanded else "-", "Önizleme" if showing_preview else "Son genişletme"),
    ("Çıktı biçimi", cfg.get("output_format"), "M05"),
])

footer()
