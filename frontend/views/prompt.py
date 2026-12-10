"""P04 · Prompt genişletme laboratuvarı (M05) — Sadakat Kalkanı & 4 şeritli bütçe."""
from __future__ import annotations

from uuid import uuid4
import streamlit as st
from backend.client import LocalAPIError
from frontend.common import (
    active_config,
    api,
    budget_4lane_bar,
    fidelity_meter_html,
    footer,
    html,
    load_context_analysis,
    load_export,
    page_header,
    pill,
    require_conversation,
    submit,
    tiles,
)
from frontend.formatting import dash, latest_expanded, parse_prompt_sections, safe_html, short_hash

_KIND_LABELS = {
    "formula": "Formül",
    "complexity": "Karmaşıklık",
    "code": "Kod",
    "constraint": "Kısıt",
}


def _mutate_fidelity_shield(conv_id: str, term: str, action: str) -> None:
    try:
        api().call("POST", f"/v1/conversations/{conv_id}/fidelity/inject", {"term": term, "action": action})
        # Refresh active preview prompt immediately so KISITLAR & SADAKAT KALKANI reflects the change
        prev = st.session_state.get("preview_prompt")
        if isinstance(prev, dict) and prev.get("suggestion_id"):
            try:
                refreshed = api().call(
                    "GET",
                    f"/v1/conversations/{conv_id}/suggestions/{prev['suggestion_id']}/preview",
                )
                st.session_state.preview_prompt = refreshed
            except LocalAPIError:
                pass
        st.session_state.toast_msg = (
            f"'{term}' Sadakat Kalkanı'na eklendi."
            if action == "add"
            else f"'{term}' Sadakat Kalkanı'ndan kaldırıldı."
        )
        st.rerun()
    except LocalAPIError as exc:
        st.error("Sadakat Kalkanı güncellenemedi: " + str(exc))


page_header("P04 · M05", "Prompt genişletme laboratuvarı")
cid, _ = require_conversation()
cfg = active_config()
export = load_export(cid)
analysis = load_context_analysis(cid)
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

# Sadakat Kalkanı (Context Fidelity Guard)
fidelity = (analysis or {}).get("fidelity") if isinstance(analysis, dict) else None
fid_items = (fidelity or {}).get("items") or [] if isinstance(fidelity, dict) else []
injected_terms = list((analysis or {}).get("injected_terms") or []) if isinstance(analysis, dict) else []
dropped_items = [it for it in fid_items if not it.get("in_context") and not it.get("injected")]

with st.container(border=True):
    st.subheader("Sadakat Kalkanı (Context Fidelity Guard)")
    html(fidelity_meter_html(fidelity))

    if dropped_items:
        html(
            f"<div class='if-alert-danger'>Pencere dışına düşen {len(dropped_items)} kritik terim/kısıt tespit edildi. "
            "Prompt genişletme bloğuna (KISITLAR &amp; SADAKAT KALKANI) kayıpsız geri eklemek için +Ekle / Geri Ekle düğmesine basın.</div>"
        )
        for d_idx, item in enumerate(dropped_items):
            term = str(item.get("term") or "").strip()
            if not term:
                continue
            kind_lbl = _KIND_LABELS.get(str(item.get("kind") or ""), dash(item.get("kind")))
            dc1, dc2 = st.columns([3.8, 1.4], vertical_alignment="center")
            with dc1:
                html(
                    "<div class='if-alert-danger' style='margin:3px 0;padding:8px 12px'>"
                    "<div class='if-card-head' style='margin:0'>"
                    f"<div><span class='if-pill'>{safe_html(kind_lbl)}</span> <span class='if-fid-chip if-fid-drop'>{safe_html(term)}</span></div>"
                    "<span class='if-fid-drop'>Pencere dışı</span>"
                    "</div></div>"
                )
            with dc2:
                if st.button("+Ekle / Geri Ekle", type="primary", key=f"p04_drop_add_{d_idx}", disabled=busy, use_container_width=True):
                    _mutate_fidelity_shield(cid, term, "add")

    if injected_terms:
        st.caption(f"Aktif kalkan terimleri ({len(injected_terms)}) — sonraki genişletme ve önizlemelere otomatik eklenir")
        for i_idx, term in enumerate(injected_terms):
            ic1, ic2 = st.columns([4.0, 1.1], vertical_alignment="center")
            with ic1:
                html(
                    "<div class='if-panel-soft' style='margin:3px 0;padding:7px 12px'>"
                    "<div class='if-card-head' style='margin:0'>"
                    f"<span class='if-fid-chip if-fid-ok'>{safe_html(term)}</span>"
                    "<span class='if-fid-ok'>Kalkan aktif</span>"
                    "</div></div>"
                )
            with ic2:
                if st.button("Kaldır", key=f"p04_inj_rm_{i_idx}", disabled=busy, use_container_width=True):
                    _mutate_fidelity_shield(cid, term, "remove")

    if not dropped_items and not injected_terms:
        if fid_items:
            st.caption(f"Çıkarılan tüm {len(fid_items)} öğe aktif bağlam penceresinde korunuyor.")
        else:
            st.caption("Konuşmada pencere dışına düşen terim veya aktif kalkan kısıtı yok.")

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
                is_shield = title == "KISITLAR & SADAKAT KALKANI" or "SADAKAT KALKANI" in title.upper()
                sec_cls = "if-psec if-psec-shield" if is_shield else "if-psec"
                with target_col:
                    html(
                        f"<div class='{sec_cls}'>"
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

# Live 4-lane budget bar
with st.container(border=True):
    st.subheader("4 Şeritli Bütçe Dağılımı")
    budget_4lane_bar((analysis or {}).get("budget") if isinstance(analysis, dict) else None)

footer()
