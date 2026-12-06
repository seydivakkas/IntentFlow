"""P01 · Akıllı sohbet."""
from __future__ import annotations

from uuid import uuid4
import streamlit as st
from backend.client import LocalAPIError
from frontend.common import (
    active_config,
    api,
    bar,
    footer,
    html,
    intent_badge,
    load_export,
    page_header,
    pill,
    submit,
    view,
)
from frontend.formatting import (
    backend_mode,
    dash,
    find_prediction,
    find_snapshot,
    intent_label,
    latest_expanded,
    md_escape,
    model_display_name,
    parse_prompt_sections,
    safe_html,
)

page_header("P01 · WORKSPACE", "Akıllı sohbet")

ctx = view()
cfg = active_config()
health = ctx.get("health")
m_name = model_display_name(cfg, health) if ctx.get("api_ok") else "-"
mode_lbl = backend_mode(cfg) if ctx.get("api_ok") else "-"
busy = st.session_state.pending is not None

top_left, top_mid, top_right = st.columns([2.2, 1.1, 1.1], vertical_alignment="center")
with top_left:
    data_pre = ctx.get("data") or {}
    convo_pre = data_pre.get("conversation") or {}
    learn_txt = "Açık" if convo_pre.get("consent") else "Kapalı"
    pill(f"{m_name} · {mode_lbl} · Öğrenme: {learn_txt}", accent=True)
with top_mid:
    insp_label = "Inspector'ı kapat" if st.session_state.inspector_open else "Inspector"
    if st.button(insp_label, key="toggle_inspector", use_container_width=True):
        st.session_state.inspector_open = not st.session_state.inspector_open
        st.rerun()
with top_right:
    with st.popover("+ Yeni konuşma", disabled=busy or not ctx.get("api_ok"), use_container_width=True):
        consent = st.checkbox(
            "Davranışsal öğrenmeye izin ver",
            value=bool(st.session_state.last_consent),
            key="new_conv_consent",
        )
        if st.button("Oluştur", type="primary", use_container_width=True, disabled=busy):
            try:
                created = api().call("POST", "/v1/conversations", {"consent": consent})
                st.session_state.last_consent = bool(consent)
                st.session_state.cid = created["id"]
                st.session_state.toast_msg = "Yeni konuşma oluşturuldu."
                st.rerun()
            except LocalAPIError as exc:
                st.error(str(exc))

if not ctx.get("api_ok"):
    st.error("Yerel API erişilemiyor: " + dash(ctx.get("api_error")))
    footer()
    st.stop()

if not cfg.get("model_loaded"):
    err_code = dash(cfg.get("model_error"))
    with st.container(border=True):
        w_left, w_right = st.columns([3.5, 1.5], vertical_alignment="center")
        with w_left:
            st.warning(
                f"Yerel LLM şu an yüklü değil ({err_code}). "
                "Sahte/demo yanıt üretilmez; Model yöneticisinden yerel bir GGUF dosyası seçip uygulayın."
            )
        with w_right:
            if st.button("Model yöneticisi (P07)", use_container_width=True):
                st.switch_page("views/model.py")

cid = ctx.get("cid")
data = ctx.get("data")
if not cid or not data:
    st.info("Başlamak için '+ Yeni konuşma' düğmesiyle yeni bir konuşma oluştur.")
    footer()
    st.stop()


def _render_inspector(conv_id: str, latest_turn: dict | None) -> None:
    with st.container(border=True):
        st.subheader("Canlı Boru Hattı")
        t_ctx, t_rank, t_prompt = st.tabs(["Bağlam", "Skorlar", "Prompt"])
        export = load_export(conv_id) if (latest_turn or st.session_state.inspector_open) else None

        with t_ctx:
            turn_id = latest_turn["turn_id"] if latest_turn else None
            snap = find_snapshot(export, turn_id)
            if not snap:
                st.caption("Bağlam kaydı: -")
            else:
                snap_data = snap.get("data") or {}
                pred = find_prediction(export, snap.get("id"))
                pred_data = pred.get("data") if pred else {}
                token_count = snap_data.get("token_count", snap.get("token_count"))
                max_ctx = cfg.get("MAX_CONTEXT_TOKENS")
                tok_txt = f"{token_count} / {max_ctx}" if (token_count is not None and max_ctx is not None) else "-"
                st.caption(f"Bağlam token'ı: {tok_txt}")
                st.caption(f"Mevcut niyet: {intent_label(pred_data.get('current', '')) if pred_data else '-'}")
                st.caption(f"Sonraki niyet: {intent_label(pred_data.get('next_intent', '')) if pred_data else '-'}")
                conf = float(pred_data["confidence"]) if pred_data and pred_data.get("confidence") is not None else None
                st.caption(f"Güven: {conf:.2f}" if conf is not None else "Güven: -")
                bar(conf if conf is not None else 0.0)

        with t_rank:
            sugg = (latest_turn or {}).get("suggestions") or []
            if not sugg:
                st.caption("Öneri skoru: -")
            else:
                for card in sugg:
                    feat = card.get("features") or {}
                    html(
                        "<div class='if-line'>"
                        f"<span>#{safe_html(card['rank'])} · {safe_html(intent_label(card['intent']))}</span>"
                        f"<strong class='if-accent if-score'>{card['score']:.3f}</strong>"
                        "</div>"
                    )
                    for title, key in (
                        ("Bağlam", "relevance"),
                        ("Niyet", "intent_affinity"),
                        ("Öğrenme", "learned"),
                        ("Yenilik", "novelty"),
                    ):
                        val = float(feat.get(key, 0.0))
                        st.caption(f"{title}: {val:.2f}")
                        bar(val)

        with t_prompt:
            expanded_data = (latest_turn or {}).get("expanded_prompt")
            if not expanded_data:
                _, expanded_data = latest_expanded(export)
            if not expanded_data:
                st.caption("Genişletilmiş prompt: -")
            else:
                st.caption(
                    f"Şablon: {dash(expanded_data.get('template_version'))} · "
                    f"Token: {dash(expanded_data.get('token_count'))}"
                )
                for title, body in parse_prompt_sections(expanded_data.get("text", ""))[:3]:
                    html(
                        "<div class='if-psec'>"
                        f"<div class='if-psec-title'>{safe_html(title)}</div>"
                        f"<div class='if-psec-body'>{safe_html(body)}</div>"
                        "</div>"
                    )
                if st.button("Prompt laboratuvarı", key="insp_go_prompt", use_container_width=True):
                    st.switch_page("views/prompt.py")


latest = data.get("latest")
enabled = bool(data["conversation"]["consent"])
messages = data.get("messages") or []

if st.session_state.inspector_open:
    main_col, insp_col = st.columns([2.2, 1], gap="medium")
else:
    main_col = st.container()
    insp_col = None

with main_col:
    if not messages:
        html(
            "<div class='if-empty'>"
            f"<h3>{safe_html(m_name)} Çalışma Alanı</h3>"
            "<p class='muted'>Sorgunuzu aşağıya yazarak yerel model akışını başlatın.</p>"
            "</div>"
        )
    else:
        for row in messages:
            role = row["role"]
            avatar = ":material/person:" if role == "user" else ":material/auto_awesome:"
            with st.chat_message(role, avatar=avatar):
                if role != "user":
                    st.caption(f"INTENTFLOW · {m_name.upper()}")
                # Plain text prevents model-produced markdown URLs/images from loading resources.
                st.text(row["content"])

    if latest:
        expanded = latest.get("expanded_prompt")
        if expanded and st.session_state.show_prompt:
            with st.container(border=True):
                c_left, c_right = st.columns([4, 1], vertical_alignment="center")
                with c_left:
                    st.subheader("Son genişletilen prompt")
                    st.caption(
                        f"Şablon: {dash(expanded.get('template_version'))} · "
                        f"Token: {dash(expanded.get('token_count'))}"
                    )
                with c_right:
                    if st.button("İncele", use_container_width=True):
                        st.switch_page("views/prompt.py")

        if latest.get("status") == "complete" and len(latest.get("suggestions") or []) == 3:
            st.subheader("Sonraki adım önerileri")
            st.caption("3 yerel öneri")
            cols = st.columns(3)
            for col, card in zip(cols, latest["suggestions"]):
                with col:
                    with st.container(key="ifcard_" + card["id"]):
                        intent_badge(card["intent"])
                        if st.button(
                            md_escape(card["label"]),
                            key="card_" + card["id"],
                            use_container_width=True,
                            disabled=busy,
                        ):
                            submit(
                                "POST",
                                f"/v1/conversations/{cid}/suggestions/{card['id']}/execute",
                                {"request_key": uuid4().hex},
                            )
                        if st.session_state.show_scores:
                            html(f"<small class='if-score'>{card['score']:.2f} ↗</small>")
                        if enabled:
                            b1, b2 = st.columns(2)
                            if b1.button("Uygun", key="like_" + card["id"], disabled=busy, use_container_width=True):
                                submit(
                                    "POST",
                                    "/v1/feedback",
                                    {"conversation_id": cid, "suggestion_id": card["id"], "rating": 1},
                                    toast="Geri bildirim kaydedildi.",
                                )
                            if b2.button("Uygun değil", key="dislike_" + card["id"], disabled=busy, use_container_width=True):
                                submit(
                                    "POST",
                                    "/v1/feedback",
                                    {"conversation_id": cid, "suggestion_id": card["id"], "rating": -1},
                                    toast="Geri bildirim kaydedildi.",
                                )
            with st.expander("Öneri ve model izleri"):
                st.json({"suggestions": latest["suggestions"], "model_runs": latest["model_runs"]})
        elif latest.get("status") == "suggestions_failed":
            st.warning("Yanıt kaydedildi ancak üç geçerli takip önerisi üretilemedi: " + dash(latest.get("error_code")))

if insp_col is not None:
    with insp_col:
        _render_inspector(cid, latest)

query = st.chat_input(f"{m_name} modeline sorun...", disabled=busy)
if query:
    submit("POST", f"/v1/conversations/{cid}/messages", {"query": query, "request_key": uuid4().hex})

footer()
