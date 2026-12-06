"""P01 · Akıllı sohbet — kullanıcı dostu konuşma akışı ve Canlı Boru Hattı Inspector."""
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
    latest_metrics,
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
provider_lbl = str(cfg.get("MODEL_PROVIDER", "")).upper() if ctx.get("api_ok") else "-"
mode_lbl = backend_mode(cfg) if ctx.get("api_ok") else "-"
busy = st.session_state.pending is not None


def _badge_html(intent_key: str) -> str:
    safe_cls = "".join(ch for ch in str(intent_key) if ch.isalnum() or ch == "_")
    return f"<span class='if-badge if-intent-{safe_cls}' style='margin:0'>{safe_html(intent_label(intent_key))}</span>"


def _bar_row_html(label: str, val: float) -> str:
    pct = max(0.0, min(100.0, float(val) * 100.0))
    return (
        f"<div class='if-bar-row'><span>{safe_html(label)}</span><b>{val:.2f}</b></div>"
        f"<div class='if-bar'><i style='width:{pct:.1f}%'></i></div>"
    )


top_left, top_mid, top_right = st.columns([2.2, 1.1, 1.1], vertical_alignment="center")
with top_left:
    data_pre = ctx.get("data") or {}
    convo_pre = data_pre.get("conversation") or {}
    learn_txt = "Açık" if convo_pre.get("consent") else "Kapalı"
    pill(f"{m_name} · {provider_lbl} · {mode_lbl} · Öğrenme: {learn_txt}", accent=True)
with top_mid:
    insp_label = "Inspector'ı kapat" if st.session_state.inspector_open else "Canlı Boru Hattı"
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
        st.warning(
            f"Yerel LLM şu an yüklü değil ({err_code}). "
            "Sahte/demo yanıt üretilmez; Model yöneticisinden yerel bir model seçip uygulayın."
        )
        if st.button("Model yöneticisine git (P07)", type="primary"):
            st.switch_page("views/model.py")

cid = ctx.get("cid")
data = ctx.get("data")
if not cid or not data:
    html(
        "<div class='if-empty'>"
        "<h3>Henüz aktif bir konuşma yok</h3>"
        "<p class='muted'>Başlamak için sağ üstteki <b>+ Yeni konuşma</b> düğmesini kullanın.</p>"
        "</div>"
    )
    footer()
    st.stop()


def _render_inspector(conv_id: str, latest_turn: dict | None) -> None:
    with st.container(border=True):
        st.subheader("Canlı Boru Hattı")
        t_ctx, t_rank, t_prompt = st.tabs(["Bağlam", "Skorlar", "Prompt"])
        export = load_export(conv_id)

        with t_ctx:
            turn_id = latest_turn["turn_id"] if latest_turn else None
            snap = find_snapshot(export, turn_id)
            if not snap:
                html("<div class='if-panel-soft'><small>Bağlam kaydı: -</small></div>")
            else:
                snap_data = snap.get("data") or {}
                pred = find_prediction(export, snap.get("id"))
                pred_data = pred.get("data") if pred else {}
                token_count = snap_data.get("token_count", snap.get("token_count"))
                max_ctx = cfg.get("MAX_CONTEXT_TOKENS")
                tok_txt = f"{token_count} / {max_ctx}" if (token_count is not None and max_ctx is not None) else "-"
                conf = float(pred_data["confidence"]) if pred_data and pred_data.get("confidence") is not None else None
                cur_badge = _badge_html(pred_data["current"]) if pred_data and pred_data.get("current") else "-"
                next_lbl = intent_label(pred_data.get("next_intent", "")) if pred_data else "-"
                conf_val = f"{conf:.2f}" if conf is not None else "-"
                html(
                    "<div class='if-panel-soft'>"
                    "<small>TAHMİNİ NİYET (M02)</small>"
                    f"<div class='if-card-head' style='margin-top:6px'>{cur_badge}<b class='if-accent if-score'>{conf_val}</b></div>"
                    f"<div class='if-bar'><i style='width:{(conf or 0.0) * 100:.1f}%'></i></div>"
                    f"<small>Sonraki niyet: <b>{safe_html(next_lbl)}</b> · Token: {safe_html(tok_txt)}</small>"
                    "</div>"
                )
                lines = []
                for item in snap_data.get("history") or []:
                    lines.append(f"{item.get('role', 'user')}: {item.get('content', '')}")
                if snap_data.get("current_query"):
                    lines.append(f"user: {snap_data['current_query']}")
                if snap_data.get("answer"):
                    lines.append(f"assistant: {snap_data['answer']}")
                if lines:
                    st.code("\n".join(lines), language=None, wrap_lines=True)
                if st.button("Tam bağlam analizi (P02)", key="insp_go_ctx", use_container_width=True):
                    st.switch_page("views/context.py")

        with t_rank:
            sugg = (latest_turn or {}).get("suggestions") or []
            if not sugg:
                html("<div class='if-panel-soft'><small>Öneri skoru: -</small></div>")
            else:
                for card in sugg:
                    feat = card.get("features") or {}
                    bars_html = "".join(
                        _bar_row_html(lbl, float(feat.get(k, 0.0)))
                        for lbl, k in (
                            ("Bağlam", "relevance"),
                            ("Niyet", "intent_affinity"),
                            ("Öğrenme", "learned"),
                            ("Yenilik", "novelty"),
                        )
                    )
                    html(
                        "<div class='if-panel-soft'>"
                        f"<div class='if-card-head'>{_badge_html(card['intent'])}"
                        f"<b class='if-accent if-score'>#{safe_html(card['rank'])} · {card['score']:.3f}</b></div>"
                        f"<div style='font-size:13px;font-weight:600;margin-bottom:6px'>{safe_html(card['label'])}</div>"
                        f"{bars_html}"
                        "</div>"
                    )
                if st.button("Öneri laboratuvarı (P03)", key="insp_go_rank", use_container_width=True):
                    st.switch_page("views/suggestions.py")

        with t_prompt:
            expanded_data = (latest_turn or {}).get("expanded_prompt")
            if not expanded_data:
                _, expanded_data = latest_expanded(export)
            if not expanded_data:
                html("<div class='if-panel-soft'><small>Genişletilmiş prompt: -</small></div>")
            else:
                st.caption(
                    f"Şablon: {dash(expanded_data.get('template_version'))} · "
                    f"Token: {dash(expanded_data.get('token_count'))}"
                )
                for title, body in parse_prompt_sections(expanded_data.get("text", ""))[:4]:
                    html(
                        "<div class='if-psec'>"
                        f"<div class='if-psec-title'>{safe_html(title)}</div>"
                        f"<div class='if-psec-body'>{safe_html(body)}</div>"
                        "</div>"
                    )
                if st.button("Prompt laboratuvarı (P04)", key="insp_go_prompt", use_container_width=True):
                    st.switch_page("views/prompt.py")


def _render_suggestion_card(conv_id: str, card: dict, learn_enabled: bool, is_busy: bool) -> None:
    """Render a single suggestion card with zero nested st.columns calls."""
    with st.container(key="ifcard_" + card["id"]):
        score_part = f"<b class='if-accent if-score'>#{safe_html(card['rank'])} · {card['score']:.2f}</b>" if st.session_state.show_scores else f"<small>#{safe_html(card['rank'])}</small>"
        html(f"<div class='if-card-head'>{_badge_html(card['intent'])}{score_part}</div>")
        if st.button(
            md_escape(card["label"]),
            key="card_" + card["id"],
            use_container_width=True,
            disabled=is_busy,
        ):
            submit(
                "POST",
                f"/v1/conversations/{conv_id}/suggestions/{card['id']}/execute",
                {"request_key": uuid4().hex},
            )
        if learn_enabled:
            fb_key = "fb_" + card["id"]
            choice = st.segmented_control(
                "Geri bildirim",
                ["Uygun", "Uygun değil"],
                key=fb_key,
                label_visibility="collapsed",
                disabled=is_busy,
            )
            sent_key = "fb_sent_" + card["id"]
            if choice and st.session_state.get(sent_key) != choice:
                st.session_state[sent_key] = choice
                rating = 1 if choice == "Uygun" else -1
                submit(
                    "POST",
                    "/v1/feedback",
                    {"conversation_id": conv_id, "suggestion_id": card["id"], "rating": rating},
                    toast="Olumlu geri bildirim kaydedildi." if rating == 1 else "Olumsuz geri bildirim kaydedildi.",
                )


latest = data.get("latest")
enabled = bool(data["conversation"]["consent"])
messages = data.get("messages") or []
latest_run_meta = latest_metrics((latest or {}).get("model_runs"))

if st.session_state.inspector_open:
    main_col, insp_col = st.columns([1.85, 1], gap="large")
else:
    main_col = st.container()
    insp_col = None

with main_col:
    if not messages:
        html(
            "<div class='if-empty'>"
            f"<h3>{safe_html(m_name)} Çalışma Alanı</h3>"
            "<p class='muted'>Aşağıya bir soru yazın; yerel model yanıtı ve bağlama özel 3 takip adımı otomatik hazırlanır.</p>"
            "</div>"
        )
    else:
        total_msgs = len(messages)
        for idx, row in enumerate(messages):
            role = row["role"]
            ts = str(row.get("created_at") or "")[11:16]
            avatar = ":material/person:" if role == "user" else ":material/auto_awesome:"
            with st.chat_message(role, avatar=avatar):
                sender = "SEN" if role == "user" else f"INTENTFLOW · {m_name.upper()}"
                html(f"<div class='if-msg-meta'><span>{safe_html(sender)}</span><small>{safe_html(ts)}</small></div>")
                # Plain text prevents model-produced markdown URLs/images from loading resources.
                st.text(row["content"])
                if role != "user" and idx == total_msgs - 1 and latest_run_meta:
                    lat = latest_run_meta.get("latency_ms")
                    tps = latest_run_meta.get("tokens_per_second_end_to_end")
                    parts = []
                    if isinstance(lat, (int, float)):
                        parts.append(f"{lat / 1000:.1f} sn")
                    if isinstance(tps, (int, float)):
                        parts.append(f"{tps:.1f} token/sn")
                    if parts:
                        st.caption(" · ".join(parts))

    if latest:
        expanded = latest.get("expanded_prompt")
        if expanded and st.session_state.show_prompt:
            with st.container(border=True):
                html(
                    "<div class='if-card-head'>"
                    "<div><small class='if-accent'><b>SON GENİŞLETİLEN PROMPT</b></small><br>"
                    f"<small>Şablon: {safe_html(dash(expanded.get('template_version')))} · "
                    f"Token: {safe_html(dash(expanded.get('token_count')))}</small></div>"
                    "</div>"
                )
                if st.button("Prompt laboratuvarında incele (P04)", key="go_p04_from_chat"):
                    st.switch_page("views/prompt.py")

        if latest.get("status") == "complete" and len(latest.get("suggestions") or []) == 3:
            st.subheader("Sonraki adım önerileri")
            st.caption("Tek tıkla çalıştırın; seçtiğiniz öneri bağlamla genişletilerek yerel modele gönderilir.")
            if st.session_state.inspector_open:
                # Inspector açıkken 1 sütunlu ferah kartlar (asla 3. seviye iç içe sütun oluşmaz).
                for card in latest["suggestions"]:
                    _render_suggestion_card(cid, card, enabled, busy)
            else:
                cols = st.columns(3)
                for col, card in zip(cols, latest["suggestions"]):
                    with col:
                        _render_suggestion_card(cid, card, enabled, busy)

            with st.expander("Öneri ve model izleri (JSON)"):
                st.json({"suggestions": latest["suggestions"], "model_runs": latest["model_runs"]})
        elif latest.get("status") == "suggestions_failed":
            st.warning(
                "Yanıt kaydedildi ancak üç geçerli takip önerisi üretilemedi: "
                + dash(latest.get("error_code"))
            )

if insp_col is not None:
    with insp_col:
        _render_inspector(cid, latest)

query = st.chat_input(f"{m_name} modeline sorun...", disabled=busy)
if query:
    submit("POST", f"/v1/conversations/{cid}/messages", {"query": query, "request_key": uuid4().hex})

footer()
