"""P01 · Akıllı sohbet — v3 öneri çubuğu, 3 görünüm modu, önizleme/düzenleme/sabitleme ve Canlı Boru Hattı."""
from __future__ import annotations

from uuid import uuid4
import streamlit as st
from backend.client import LocalAPIError
from frontend.common import (
    COMPRESSION_LABELS,
    STRATEGY_LABELS,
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
    render_pending_banner,
    sparkbar_html,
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
    style_lbl = dash(cfg.get("suggestion_style")) if ctx.get("api_ok") else "-"
    pill(f"{m_name} · {provider_lbl} · {mode_lbl} · Strateji: {style_lbl} · Öğrenme: {learn_txt}", accent=True)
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
                st.session_state.pinned_ids = []
                st.session_state.preview_prompt = None
                st.session_state.draft_edit_open = False
                st.session_state.fb_prompt_card = None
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


def _refresh_cards(conv_id: str, turn_id: str, exclude_intents=None, exclude_labels=None, style=None, msg: str = "Alternatif öneriler üretildi.") -> None:
    pinned = [pid for pid in st.session_state.get("pinned_ids", [])]
    body = {
        "pinned_ids": pinned,
        "exclude_intents": list(exclude_intents or []),
        "exclude_labels": list(exclude_labels or []),
    }
    if style:
        body["style"] = style
    submit(
        "POST",
        f"/v1/conversations/{conv_id}/turns/{turn_id}/suggestions/refresh",
        body,
        toast=msg,
    )


def _open_preview(conv_id: str, card_id: str) -> None:
    try:
        preview = api().call("GET", f"/v1/conversations/{conv_id}/suggestions/{card_id}/preview")
        st.session_state.preview_prompt = preview
        st.session_state.inspector_open = True
        st.session_state.inspector_focus = "Prompt"
        st.session_state.toast_msg = "Prompt önizlemesi Inspector'da açıldı."
        st.rerun()
    except LocalAPIError as exc:
        st.error("Prompt önizlemesi alınamadı: " + str(exc))


def _prompt_section_html(title: str, body: str) -> str:
    sec_cls = "if-psec if-psec-shield" if "SADAKAT KALKANI" in str(title).upper() else "if-psec"
    return (
        f"<div class='{sec_cls}'>"
        f"<div class='if-psec-title'>{safe_html(title)}</div>"
        f"<div class='if-psec-body'>{safe_html(body)}</div>"
        "</div>"
    )


def _toggle_fidelity_term(conv_id: str, term: str, action: str) -> None:
    try:
        api().call(
            "POST",
            f"/v1/conversations/{conv_id}/fidelity/inject",
            {"term": term, "action": action},
        )
        prev_obj = st.session_state.get("preview_prompt")
        if prev_obj and prev_obj.get("suggestion_id"):
            try:
                st.session_state.preview_prompt = api().call(
                    "GET",
                    f"/v1/conversations/{conv_id}/suggestions/{prev_obj['suggestion_id']}/preview",
                )
            except LocalAPIError:
                pass
        st.session_state.toast_msg = (
            "Terim Sadakat Kalkanı'na eklendi."
            if action == "add"
            else "Terim Sadakat Kalkanı'ndan kaldırıldı."
        )
        st.rerun()
    except LocalAPIError as exc:
        st.toast(f"Sadakat Kalkanı güncellenemedi: {exc}")


def _render_inspector(conv_id: str, latest_turn: dict | None, analysis: dict | None) -> None:
    with st.container(border=True):
        st.subheader("Canlı Boru Hattı")
        focus = st.session_state.get("inspector_focus", "Bağlam")
        if focus == "Prompt":
            t_prompt, t_ctx, t_rank = st.tabs(["Prompt", "Bağlam", "Skorlar"])
        elif focus == "Skorlar":
            t_rank, t_ctx, t_prompt = st.tabs(["Skorlar", "Bağlam", "Prompt"])
        else:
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

            if isinstance(analysis, dict) and analysis:
                strat_key = analysis.get("strategy")
                strat_lbl = STRATEGY_LABELS.get(str(strat_key), dash(strat_key))
                comp_key = analysis.get("compression_level")
                comp_lbl = COMPRESSION_LABELS.get(str(comp_key), dash(comp_key))
                comp_trig = bool(analysis.get("compression_triggered"))
                fill_raw = analysis.get("fill_pct")
                thresh_raw = analysis.get("compression_threshold_pct")
                fill_val = float(fill_raw) if isinstance(fill_raw, (int, float)) else None
                if comp_trig and fill_val is not None and isinstance(thresh_raw, (int, float)) and fill_val >= float(thresh_raw):
                    comp_note = f"{comp_lbl} · Oto-tetiklendi"
                elif comp_trig:
                    comp_note = f"{comp_lbl} · Aktif"
                else:
                    comp_note = comp_lbl
                fill_txt = f"Doluluk %{fill_val:.1f}" if fill_val is not None else "Doluluk -"
                thresh_txt = f"Eşik %{int(thresh_raw)}" if isinstance(thresh_raw, (int, float)) else "Eşik -"
                if fill_val is None:
                    fill_cls = "if-fid-ok"
                elif fill_val >= 90.0:
                    fill_cls = "if-fid-drop"
                elif comp_trig or (isinstance(thresh_raw, (int, float)) and fill_val >= float(thresh_raw)):
                    fill_cls = "if-fid-warn"
                else:
                    fill_cls = "if-fid-ok"
                pin_cnt = len(analysis.get("pinned_message_ids") or [])
                html(
                    "<div class='if-panel-soft'>"
                    f"<div class='if-card-head'><small>BAĞLAM TOPOLOJİSİ</small><span class='{fill_cls}'>{safe_html(fill_txt)}</span></div>"
                    f"<div style='font-size:12.5px;font-weight:650;margin-bottom:3px'>{safe_html(strat_lbl)}</div>"
                    f"<small>Sıkıştırma: <b>{safe_html(comp_note)}</b> · {safe_html(thresh_txt)} · Çıpa: <b>{pin_cnt}</b></small>"
                    "</div>"
                )
            else:
                html("<div class='if-panel-soft'><small>Bağlam topolojisi: -</small></div>")

            fid_obj = analysis.get("fidelity") if isinstance(analysis, dict) else None
            html(fidelity_meter_html(fid_obj))

            if isinstance(analysis, dict):
                fid_items = (fid_obj or {}).get("items") or []
                injected_list = [str(t) for t in (analysis.get("injected_terms") or []) if str(t).strip()]
                injected_set = set(injected_list)
                dropped_seen: set[str] = set()
                dropped_items: list[dict] = []
                for it in fid_items:
                    if not isinstance(it, dict) or it.get("in_context"):
                        continue
                    term_s = str(it.get("term") or "").strip()
                    if not term_s or term_s in dropped_seen:
                        continue
                    dropped_seen.add(term_s)
                    dropped_items.append(it)

                if dropped_items:
                    st.caption("Pencere dışına düşen terimler")
                    for d_idx, it in enumerate(dropped_items):
                        term_s = str(it.get("term") or "").strip()
                        kind_s = dash(it.get("kind"))
                        is_inj = bool(it.get("injected")) or (term_s in injected_set)
                        c_term, c_btn = st.columns([2.1, 1], vertical_alignment="center")
                        with c_term:
                            chip_cls = "if-fid-chip if-fid-warn" if is_inj else "if-fid-chip if-fid-drop"
                            html(f"<span class='{chip_cls}'>{safe_html(term_s)}</span> <small>({safe_html(kind_s)})</small>")
                        with c_btn:
                            if is_inj:
                                if st.button("Kaldır", key=f"insp_fid_rm_{d_idx}", use_container_width=True):
                                    _toggle_fidelity_term(conv_id, term_s, "remove")
                            else:
                                if st.button("+Ekle", key=f"insp_fid_add_{d_idx}", type="primary", use_container_width=True):
                                    _toggle_fidelity_term(conv_id, term_s, "add")

                extra_injected = [t for t in injected_list if t not in dropped_seen]
                if extra_injected:
                    st.caption("Aktif Sadakat Kalkanı terimleri")
                    for e_idx, term_s in enumerate(extra_injected):
                        c_term, c_btn = st.columns([2.1, 1], vertical_alignment="center")
                        with c_term:
                            html(f"<span class='if-fid-chip if-fid-ok'>{safe_html(term_s)}</span>")
                        with c_btn:
                            if st.button("Kaldır", key=f"insp_fid_inj_rm_{e_idx}", use_container_width=True):
                                _toggle_fidelity_term(conv_id, term_s, "remove")

            budget_4lane_bar(analysis.get("budget") if isinstance(analysis, dict) else None)

            if snap:
                snap_data = snap.get("data") or {}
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
                    reason = dash(feat.get("reason"))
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
                        f"<div style='font-size:13px;font-weight:600;margin-bottom:2px'>{safe_html(card['label'])}</div>"
                        f"<div class='if-reason'>{safe_html(reason)}</div>"
                        f"{bars_html}"
                        "</div>"
                    )
                if st.button("Öneri laboratuvarı (P03)", key="insp_go_rank", use_container_width=True):
                    st.switch_page("views/suggestions.py")

        with t_prompt:
            prev_obj = st.session_state.get("preview_prompt")
            if prev_obj and prev_obj.get("expanded_prompt"):
                exp = prev_obj["expanded_prompt"]
                html(
                    "<div class='if-panel-soft'>"
                    f"<div class='if-card-head'><span class='if-pill'>Önizleme (çalıştırılmadı)</span>"
                    f"{_badge_html(prev_obj.get('intent', ''))}</div>"
                    f"<div style='font-size:13px;font-weight:650;margin-top:4px'>{safe_html(prev_obj.get('label', '-'))}</div>"
                    "</div>"
                )
                st.caption(
                    f"Şablon: {dash(exp.get('template_version'))} · "
                    f"Token: {dash(exp.get('token_count'))}"
                )
                for title, body in parse_prompt_sections(exp.get("text", "")):
                    html(_prompt_section_html(title, body))
                if st.button(
                    "Bu öneriyi şimdi çalıştır",
                    key="insp_exec_preview",
                    type="primary",
                    use_container_width=True,
                    disabled=busy,
                ):
                    sid = prev_obj["suggestion_id"]
                    st.session_state.preview_prompt = None
                    submit(
                        "POST",
                        f"/v1/conversations/{conv_id}/suggestions/{sid}/execute",
                        {"request_key": uuid4().hex},
                    )
            else:
                expanded_data = (latest_turn or {}).get("expanded_prompt")
                if not expanded_data:
                    _, expanded_data = latest_expanded(export)
                if not expanded_data:
                    html("<div class='if-panel-soft'><small>Genişletilmiş prompt: - (Bir kartta Önizle'ye basın veya öneri çalıştırın.)</small></div>")
                else:
                    st.caption(
                        f"Son çalıştırılan · Şablon: {dash(expanded_data.get('template_version'))} · "
                        f"Token: {dash(expanded_data.get('token_count'))}"
                    )
                    for title, body in parse_prompt_sections(expanded_data.get("text", "")):
                        html(_prompt_section_html(title, body))
                    if st.button("Prompt laboratuvarı (P04)", key="insp_go_prompt", use_container_width=True):
                        st.switch_page("views/prompt.py")


def _handle_card_action(action: str, conv_id: str, turn_id: str, card: dict, learn_enabled: bool) -> None:
    if action == "Düzenle":
        st.session_state.draft_edit_text = card["label"]
        st.session_state.draft_edit_open = True
        st.session_state.toast_msg = "Öneri düzenleme kutusuna aktarıldı."
        st.rerun()
    elif action in ("Sabitle", "Sabitli"):
        pins = list(st.session_state.get("pinned_ids", []))
        if card["id"] in pins:
            pins.remove(card["id"])
            st.session_state.toast_msg = "Sabitleme kaldırıldı."
        else:
            pins.append(card["id"])
            st.session_state.toast_msg = "Öneri sabitlendi; yenilemede korunur."
        st.session_state.pinned_ids = pins
        st.rerun()
    elif action == "Önizle":
        _open_preview(conv_id, card["id"])
    elif action in ("Uygun", "Uygun değil"):
        rating = 1 if action == "Uygun" else -1
        if not learn_enabled:
            st.session_state.fb_prompt_card = {"card": card, "rating": rating}
            st.rerun()
        elif rating == -1:
            try:
                api().call(
                    "POST",
                    "/v1/feedback",
                    {"conversation_id": conv_id, "suggestion_id": card["id"], "rating": -1},
                )
            except LocalAPIError:
                pass
            pins = [p for p in st.session_state.get("pinned_ids", []) if p != card["id"]]
            st.session_state.pinned_ids = pins
            _refresh_cards(
                conv_id,
                turn_id,
                exclude_intents=[card["intent"]],
                exclude_labels=[card["label"]],
                msg="Olumsuz geri bildirim kaydedildi; yeni aday getirildi.",
            )
        else:
            submit(
                "POST",
                "/v1/feedback",
                {"conversation_id": conv_id, "suggestion_id": card["id"], "rating": 1},
                toast="Olumlu geri bildirim kaydedildi.",
            )
    elif action == "Kaldır":
        pins = [p for p in st.session_state.get("pinned_ids", []) if p != card["id"]]
        st.session_state.pinned_ids = pins
        _refresh_cards(
            conv_id,
            turn_id,
            exclude_intents=[card["intent"]],
            exclude_labels=[card["label"]],
            msg="Öneri kaldırıldı; yerine yeni aday getirildi.",
        )


def _render_suggestion_card(conv_id: str, turn_id: str, card: dict, rank_idx: int, learn_enabled: bool, is_busy: bool, compact: bool = False) -> None:
    """Render a suggestion card (wide or compact) with zero nested st.columns calls."""
    is_pinned = card["id"] in st.session_state.get("pinned_ids", [])
    feat = card.get("features") or {}
    reason = "Sabitlendi" if is_pinned else dash(feat.get("reason"))
    key_prefix = "ifcard_top_" if rank_idx == 0 else "ifcard_"
    with st.container(key=key_prefix + card["id"]):
        top_pill = "<span class='if-top-pill'>#1 En uygun</span>" if rank_idx == 0 else ""
        pin_pill = "<span class='if-top-pill'>Sabit</span>" if is_pinned else ""
        score_part = (
            f"<b class='if-accent if-score'>{card['score']:.2f}</b>"
            if st.session_state.show_scores
            else f"<small>#{safe_html(card['rank'])}</small>"
        )
        html(f"<div class='if-card-head'><div>{_badge_html(card['intent'])}{top_pill}{pin_pill}</div>{score_part}</div>")
        if st.button(
            md_escape(card["label"]),
            key="card_" + card["id"],
            use_container_width=True,
            disabled=is_busy,
        ):
            st.session_state.preview_prompt = None
            submit(
                "POST",
                f"/v1/conversations/{conv_id}/suggestions/{card['id']}/execute",
                {"request_key": uuid4().hex},
            )
        if not compact:
            fmt_txt = dash(cfg.get("output_format"))
            tok_txt = dash(cfg.get("MAX_PROMPT_TOKENS"))
            html(
                f"<div class='if-reason'>{safe_html(reason)}</div>"
                f"<div class='if-submeta'>{safe_html(fmt_txt)} · ~{safe_html(tok_txt)} tok</div>"
                + sparkbar_html(feat)
            )
        pin_lbl = "Sabitli" if is_pinned else "Sabitle"
        opts = ["Düzenle", "Önizle", "Kaldır"] if compact else ["Düzenle", pin_lbl, "Önizle", "Uygun", "Uygun değil", "Kaldır"]
        act_key = f"act_{card['id']}_{st.session_state.sug_view}_{st.session_state.act_nonce}"
        picked = st.segmented_control(
            "Kart aksiyonu",
            opts,
            key=act_key,
            label_visibility="collapsed",
            disabled=is_busy,
        )
        if picked:
            st.session_state.act_nonce = int(st.session_state.get("act_nonce", 0)) + 1
            _handle_card_action(picked, conv_id, turn_id, card, learn_enabled)


latest = data.get("latest")
enabled = bool(data["conversation"]["consent"])
messages = data.get("messages") or []
latest_run_meta = latest_metrics((latest or {}).get("model_runs"))
analysis = load_context_analysis(cid)
pinned_msg_ids = set((analysis or {}).get("pinned_message_ids") or [])

# Keep pinned_ids scoped to current turn suggestions
current_sugg_ids = {c["id"] for c in (latest or {}).get("suggestions") or []}
st.session_state.pinned_ids = [pid for pid in st.session_state.get("pinned_ids", []) if pid in current_sugg_ids]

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
            msg_id = row.get("id")
            is_msg_pinned = bool(msg_id and msg_id in pinned_msg_ids)
            ts = str(row.get("created_at") or "")[11:16]
            avatar = ":material/person:" if role == "user" else ":material/auto_awesome:"
            with st.chat_message(role, avatar=avatar):
                sender = "SEN" if role == "user" else f"INTENTFLOW · {m_name.upper()}"
                pin_badge = "<span class='if-pin-pill'>Sabitli (Çıpa)</span>" if is_msg_pinned else ""
                html(f"<div class='if-msg-meta'><span>{safe_html(sender)}{pin_badge}</span><small>{safe_html(ts)}</small></div>")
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
                if msg_id:
                    pin_lbl = "Sabitli (Çıpa)" if is_msg_pinned else "Sabitle"
                    if st.button(pin_lbl, key=f"msg_pin_{msg_id}"):
                        try:
                            api().call(
                                "POST",
                                f"/v1/conversations/{cid}/messages/{msg_id}/pin",
                                {"pinned": not is_msg_pinned},
                            )
                            st.session_state.toast_msg = (
                                "Mesaj çıpası kaldırıldı."
                                if is_msg_pinned
                                else "Mesaj bağlam çıpası olarak sabitlendi."
                            )
                            st.rerun()
                        except LocalAPIError as exc:
                            st.toast(f"Sabitleme güncellenemedi: {exc}")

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
            tid = latest["turn_id"]
            pin_count = len(st.session_state.pinned_ids)
            status_lbl = f"3 aday · {pin_count} sabit" if pin_count else "3 aday"

            if st.session_state.sug_view == "hidden":
                html(f"<div class='if-hidden-bar'><span>Sonraki adımlar gizlendi (<b>{status_lbl}</b>)</span></div>")
                if st.button("Önerileri göster", key="show_hidden_sugs"):
                    st.session_state.sug_view = "wide"
                    st.rerun()
            else:
                st.subheader("Sonraki adımlar")
                st.caption(f"{status_lbl} · Strateji: {dash(cfg.get('suggestion_style'))}")

                # Strateji seçici (satır içi), Görünüm modu ve Yenileme (hiç nested st.columns yok!)
                cur_style = cfg.get("suggestion_style", "Dengeli")
                valid_style = cur_style if cur_style in ("Dengeli", "Akademik", "Uygulamalı") else "Dengeli"
                new_style = st.segmented_control(
                    "Öneri stratejisi",
                    ["Dengeli", "Akademik", "Uygulamalı"],
                    default=valid_style,
                    key=f"chat_inline_strategy_{valid_style}",
                    label_visibility="collapsed",
                    disabled=busy,
                )
                if new_style and new_style != valid_style:
                    _refresh_cards(cid, tid, style=new_style, msg=f"Strateji '{new_style}' olarak güncellendi ve yeni öneriler üretildi.")

                view_map = {"Geniş": "wide", "Kompakt": "compact", "Gizle": "hidden"}
                rev_view_map = {v: k for k, v in view_map.items()}
                cur_view_lbl = rev_view_map.get(st.session_state.sug_view, "Geniş")
                picked_view = st.segmented_control(
                    "Görünüm modu",
                    ["Geniş", "Kompakt", "Gizle"],
                    default=cur_view_lbl,
                    key=f"chat_sug_view_{st.session_state.sug_view}",
                    label_visibility="collapsed",
                    disabled=busy,
                )
                if picked_view in view_map and view_map[picked_view] != st.session_state.sug_view:
                    st.session_state.sug_view = view_map[picked_view]
                    st.rerun()

                if st.button("↻ Farklı öneriler", key="chat_refresh_sugs", disabled=busy):
                    if pin_count >= 3:
                        st.toast("3 öneri de sabitli; yenilemek için en az birinin sabitlemesini kaldırın.")
                    else:
                        _refresh_cards(cid, tid, msg="Alternatif öneriler yerel modelden üretildi.")

                # Öğrenme kapalıyken geri bildirim istendiyse tek tıkla etkinleştirme kutusu
                fb_prompt = st.session_state.get("fb_prompt_card")
                if fb_prompt and not enabled:
                    with st.container(border=True):
                        st.info("Geri bildirimle sıralamayı kişiselleştirmek için Davranışsal Öğrenme'yi etkinleştirin.")
                        if st.button("Öğrenmeyi etkinleştir ve geri bildirimi kaydet", type="primary", key="enable_and_fb", disabled=busy):
                            try:
                                api().call("POST", f"/v1/conversations/{cid}/learning/reset", {"consent": True})
                                st.session_state.last_consent = True
                                target_card = fb_prompt["card"]
                                target_rating = fb_prompt["rating"]
                                st.session_state.fb_prompt_card = None
                                submit(
                                    "POST",
                                    "/v1/feedback",
                                    {"conversation_id": cid, "suggestion_id": target_card["id"], "rating": target_rating},
                                    toast="Öğrenme açıldı ve geri bildiriminiz kaydedildi.",
                                )
                            except LocalAPIError as exc:
                                st.error(str(exc))
                        if st.button("Vazgeç", key="cancel_fb_prompt"):
                            st.session_state.fb_prompt_card = None
                            st.rerun()

                is_compact = st.session_state.sug_view == "compact"
                if st.session_state.inspector_open or is_compact:
                    for r_idx, card in enumerate(latest["suggestions"]):
                        _render_suggestion_card(cid, tid, card, r_idx, enabled, busy, compact=is_compact)
                else:
                    cols = st.columns(3)
                    for r_idx, (col, card) in enumerate(zip(cols, latest["suggestions"])):
                        with col:
                            _render_suggestion_card(cid, tid, card, r_idx, enabled, busy, compact=False)

            with st.expander("Öneri ve model izleri (JSON)"):
                st.json({"suggestions": latest["suggestions"], "model_runs": latest["model_runs"]})
        elif latest.get("status") == "suggestions_failed":
            st.warning(
                "Yanıt kaydedildi ancak üç geçerli takip önerisi üretilemedi: "
                + dash(latest.get("error_code"))
            )

    # Taslağa aktar / Düzenle inline kutusu
    if st.session_state.get("draft_edit_open"):
        with st.container(border=True):
            st.subheader("Öneriyi düzenle ve gönder")
            edited_q = st.text_area(
                "Düzenlenecek sorgu",
                value=st.session_state.get("draft_edit_text", ""),
                key=f"draft_edit_ta_{st.session_state.act_nonce}",
                label_visibility="collapsed",
                height=90,
            )
            if st.button("Düzenlenen sorguyu gönder", type="primary", key="send_edited_draft", disabled=busy or not edited_q.strip()):
                st.session_state.draft_edit_open = False
                st.session_state.draft_edit_text = ""
                st.session_state.preview_prompt = None
                submit("POST", f"/v1/conversations/{cid}/messages", {"query": edited_q.strip(), "request_key": uuid4().hex})
            if st.button("Düzenlemeyi kapat", key="cancel_edited_draft"):
                st.session_state.draft_edit_open = False
                st.rerun()

if insp_col is not None:
    with insp_col:
        _render_inspector(cid, latest, analysis)

render_pending_banner("btm")

query = st.chat_input(f"{m_name} modeline sorun...", disabled=busy)
if query:
    st.session_state.preview_prompt = None
    submit("POST", f"/v1/conversations/{cid}/messages", {"query": query, "request_key": uuid4().hex})

footer()
