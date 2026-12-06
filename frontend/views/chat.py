"""P01 · Akıllı sohbet."""
from __future__ import annotations

from uuid import uuid4
import streamlit as st
from backend.client import LocalAPIError
from frontend.common import api, footer, page_header, pill, settings, submit, view
from frontend.formatting import backend_mode, intent_label, md_escape

page_header("P01 · WORKSPACE", "Akıllı sohbet")

ctx = view()
cfg = settings()
busy = st.session_state.pending is not None

top_left, top_right = st.columns([3, 1], vertical_alignment="center")
with top_left:
    pill(f"Qwen3.5-2B · {backend_mode(cfg)}")
with top_right:
    with st.popover("+ Yeni konuşma", disabled=busy or not ctx.get("api_ok"), use_container_width=True):
        consent = st.checkbox("Davranışsal öğrenmeye izin ver", value=False, key="new_conv_consent")
        if st.button("Oluştur", type="primary", use_container_width=True, disabled=busy):
            try:
                created = api().call("POST", "/v1/conversations", {"consent": consent})
                st.session_state.cid = created["id"]
                st.rerun()
            except LocalAPIError as exc:
                st.error(str(exc))

if not ctx.get("api_ok"):
    st.error("Yerel API erişilemiyor: " + str(ctx.get("api_error", "")))
    footer()
    st.stop()

cid = ctx.get("cid")
data = ctx.get("data")
if not cid or not data:
    st.info("Başlamak için '+ Yeni konuşma' düğmesiyle yeni bir konuşma oluştur.")
    footer()
    st.stop()

messages = data.get("messages") or []
if not messages:
    st.caption("Yeni bir sorguyla başlayın.")
else:
    for row in messages:
        role = row["role"]
        avatar = ":material/person:" if role == "user" else ":material/auto_awesome:"
        with st.chat_message(role, avatar=avatar):
            if role != "user":
                st.caption("INTENTFLOW · QWEN3.5-2B")
            # Plain text prevents model-produced markdown URLs/images from loading resources.
            st.text(row["content"])

latest = data.get("latest")
enabled = bool(data["conversation"]["consent"])

if latest:
    expanded = latest.get("expanded_prompt")
    if expanded and st.session_state.show_prompt:
        with st.container(border=True):
            c_left, c_right = st.columns([4, 1], vertical_alignment="center")
            with c_left:
                st.subheader("Son genişletilen prompt")
                st.caption(
                    f"Şablon: {expanded.get('template_version', '—')} · "
                    f"Token: {expanded.get('token_count', '—')}"
                )
            with c_right:
                if st.button("İncele", use_container_width=True):
                    st.switch_page("views/prompt.py")

    if latest.get("status") == "complete" and len(latest.get("suggestions") or []) == 3:
        st.subheader("Sonraki adımlar")
        st.caption("3 yerel öneri")
        cols = st.columns(3)
        for col, card in zip(cols, latest["suggestions"]):
            with col:
                with st.container(key="ifcard_" + card["id"]):
                    st.caption(intent_label(card["intent"]))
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
                        st.caption(f"{card['score']:.2f} ↗")
                    if enabled:
                        b1, b2 = st.columns(2)
                        if b1.button("Uygun", key="like_" + card["id"], disabled=busy, use_container_width=True):
                            submit(
                                "POST",
                                "/v1/feedback",
                                {"conversation_id": cid, "suggestion_id": card["id"], "rating": 1},
                            )
                        if b2.button("Uygun değil", key="dislike_" + card["id"], disabled=busy, use_container_width=True):
                            submit(
                                "POST",
                                "/v1/feedback",
                                {"conversation_id": cid, "suggestion_id": card["id"], "rating": -1},
                            )
        with st.expander("Öneri ve model izleri"):
            st.json({"suggestions": latest["suggestions"], "model_runs": latest["model_runs"]})
    elif latest.get("status") == "suggestions_failed":
        st.warning("Yanıt kaydedildi ancak üç geçerli takip önerisi üretilemedi: " + str(latest.get("error_code")))

query = st.chat_input("Qwen3.5-2B'ye sorun...", disabled=busy)
if query:
    submit("POST", f"/v1/conversations/{cid}/messages", {"query": query, "request_key": uuid4().hex})

footer()
