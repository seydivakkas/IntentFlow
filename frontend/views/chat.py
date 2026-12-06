"""P01 · Akıllı sohbet."""
from __future__ import annotations

from uuid import uuid4
import streamlit as st
from backend.client import LocalAPIError
from frontend.common import (
    api,
    bar,
    footer,
    html,
    intent_badge,
    load_export,
    page_header,
    pill,
    settings,
    submit,
    view,
)
from frontend.formatting import (
    backend_mode,
    find_prediction,
    find_snapshot,
    intent_label,
    latest_expanded,
    md_escape,
    parse_prompt_sections,
    safe_html,
)

STARTER_PROMPTS = (
    "Binary Search nedir?",
    "SQL indeksleri nasıl çalışır?",
    "REST ve GraphQL farkı nedir?",
)

page_header("P01 · WORKSPACE", "Akıllı sohbet")

ctx = view()
cfg = settings()
busy = st.session_state.pending is not None

top_left, top_mid, top_right = st.columns([2.2, 1.1, 1.1], vertical_alignment="center")
with top_left:
    pill(f"Qwen3.5-2B · {backend_mode(cfg)}")
with top_mid:
    insp_label = "Inspector'ı kapat" if st.session_state.inspector_open else "Canlı Inspector"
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
    st.error("Yerel API erişilemiyor: " + str(ctx.get("api_error", "")))
    footer()
    st.stop()

cid = ctx.get("cid")
data = ctx.get("data")
if not cid or not data:
    st.info("Başlamak için '+ Yeni konuşma' düğmesiyle yeni bir konuşma oluştur.")
    footer()
    st.stop()


def _render_inspector(conv_id: str, latest_turn: dict | None) -> None:
    with st.container(border=True):
        st.subheader("Canlı Inspector")
        t_ctx, t_rank, t_prompt = st.tabs(["Bağlam", "Skor", "Prompt"])
        export = load_export(conv_id) if (latest_turn or st.session_state.inspector_open) else None

        with t_ctx:
            turn_id = latest_turn["turn_id"] if latest_turn else None
            snap = find_snapshot(export, turn_id)
            if not snap:
                st.caption("Henüz bağlam kaydı yok.")
            else:
                snap_data = snap.get("data") or {}
                pred = find_prediction(export, snap.get("id"))
                pred_data = pred.get("data") if pred else {}
                token_count = snap_data.get("token_count", snap.get("token_count", 0))
                st.caption(f"Bağlam token'ı: {token_count} / {cfg.MAX_CONTEXT_TOKENS}")
                if pred_data:
                    st.caption(f"Mevcut niyet: {intent_label(pred_data.get('current', '—'))}")
                    st.caption(f"Sonraki niyet: {intent_label(pred_data.get('next_intent', '—'))}")
                    conf = float(pred_data.get("confidence", 0.0))
                    st.caption(f"Güven: {conf:.2f}")
                    bar(conf)
                if snap_data.get("summary"):
                    st.caption("Özet")
                    st.text(snap_data["summary"])

        with t_rank:
            sugg = (latest_turn or {}).get("suggestions") or []
            if not sugg:
                st.caption("Henüz öneri skoru yok.")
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
                st.caption("Henüz genişletilmiş prompt yok.")
            else:
                st.caption(
                    f"Şablon: {expanded_data.get('template_version', 'expand.v1')} · "
                    f"Token: {expanded_data.get('token_count', '—')}"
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
        st.caption("Yeni bir sorguyla başlayın veya aşağıdaki örneklerden birini seçin:")
        scols = st.columns(len(STARTER_PROMPTS))
        for idx, (col, prompt_text) in enumerate(zip(scols, STARTER_PROMPTS)):
            with col:
                if st.button(prompt_text, key=f"starter_{idx}", use_container_width=True, disabled=busy):
                    submit(
                        "POST",
                        f"/v1/conversations/{cid}/messages",
                        {"query": prompt_text, "request_key": uuid4().hex},
                    )
    else:
        for row in messages:
            role = row["role"]
            avatar = ":material/person:" if role == "user" else ":material/auto_awesome:"
            with st.chat_message(role, avatar=avatar):
                if role != "user":
                    st.caption("INTENTFLOW · QWEN3.5-2B")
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
            st.warning("Yanıt kaydedildi ancak üç geçerli takip önerisi üretilemedi: " + str(latest.get("error_code")))

if insp_col is not None:
    with insp_col:
        _render_inspector(cid, latest)

query = st.chat_input("Qwen3.5-2B'ye sorun...", disabled=busy)
if query:
    submit("POST", f"/v1/conversations/{cid}/messages", {"query": query, "request_key": uuid4().hex})

footer()
