"""Shared Streamlit helpers for the IntentFlow Studio UI."""
from __future__ import annotations

import os
from pathlib import Path
import streamlit as st
from backend.client import Client, LocalAPIError
from llm.config import Settings
from frontend.formatting import dash, intent_label, model_display_name, safe_html

THEME_LABELS = {"light": "Gündüz", "dark": "Gece", "auto": "Sistem"}

STRATEGY_LABELS = {
    "sliding_window": "Sliding Window (Son N tur)",
    "anchor_recent": "Anchor + Recent (Çıpa + Güncel)",
    "semantic_weighted": "Semantic / Citation-Weighted",
    "hierarchical_tree": "Hierarchical Summary Tree",
}

COMPRESSION_LABELS = {
    "none": "None (Ham)",
    "extractive": "Extractive Key-Facts",
    "abstractive": "Abstractive Synthesis",
}

BUDGET_MODE_LABELS = {
    "auto_shift": "Niyet-Adaptif (Auto-Shift)",
    "manual": "Sabit (Manual)",
}


@st.cache_resource
def settings() -> Settings:
    return Settings.load(Path(os.environ["INTENTFLOW_CONFIG"]))


@st.cache_resource
def api() -> Client:
    return Client(settings().BIND_PORT)


def init_state() -> None:
    st.session_state.setdefault("cid", None)
    st.session_state.setdefault("pending", None)
    st.session_state.setdefault("theme_pref", "dark")
    st.session_state.setdefault("show_scores", True)
    st.session_state.setdefault("show_prompt", True)
    st.session_state.setdefault("inspector_open", False)
    st.session_state.setdefault("inspector_focus", "Bağlam")
    st.session_state.setdefault("sug_view", "wide")
    st.session_state.setdefault("pinned_ids", [])
    st.session_state.setdefault("preview_prompt", None)
    st.session_state.setdefault("draft_edit_text", "")
    st.session_state.setdefault("draft_edit_open", False)
    st.session_state.setdefault("fb_prompt_card", None)
    st.session_state.setdefault("act_nonce", 0)
    st.session_state.setdefault("last_consent", False)
    st.session_state.setdefault("toast_msg", None)
    st.session_state.setdefault("last_error", None)


def html(markup: str) -> None:
    """Render trusted HTML markup; dynamic values must be passed through safe_html."""
    st.markdown(markup, unsafe_allow_html=True)


def view() -> dict:
    return st.session_state.get("view", {})


def active_config() -> dict:
    """Return live backend config from GET /v1/config (empty dict if API unreachable)."""
    return view().get("config") or {}


def reconcile_pending(data: dict | None) -> None:
    """Auto-clear a stale pending lock if the backend already finished the turn or conversation changed."""
    pending = st.session_state.get("pending")
    if not pending:
        return
    if pending.get("cid") and pending.get("cid") != st.session_state.get("cid"):
        st.session_state.pending = None
        return
    latest_tid = ((data or {}).get("latest") or {}).get("turn_id")
    if latest_tid and latest_tid != pending.get("before_turn_id"):
        st.session_state.pending = None


def submit(method: str, path: str, body=None, after_page: str | None = None, toast: str | None = None) -> None:
    st.session_state.last_error = None
    is_idempotent_turn = isinstance(body, dict) and "request_key" in body
    if not is_idempotent_turn:
        try:
            m_name = model_display_name(active_config() or settings(), view().get("health"))
            with st.spinner(f"Yerel model ({m_name}) çalışıyor..."):
                api().call(method, path, body)
            if toast:
                st.session_state.toast_msg = toast
            if after_page:
                st.switch_page(after_page)
            else:
                st.rerun()
        except LocalAPIError as exc:
            st.session_state.last_error = str(exc)
            st.toast(f"İşlem tamamlanamadı: {exc}")
            st.rerun()
        return

    latest_tid = ((view().get("data") or {}).get("latest") or {}).get("turn_id")
    st.session_state.pending = {
        "method": method,
        "path": path,
        "body": body,
        "after_page": after_page,
        "toast": toast,
        "cid": st.session_state.get("cid"),
        "before_turn_id": latest_tid,
    }
    send_pending()


def send_pending() -> None:
    pending = st.session_state.pending
    if pending is None:
        return
    try:
        m_name = model_display_name(active_config() or settings(), view().get("health"))
        with st.spinner(f"Yerel model ({m_name}) çalışıyor..."):
            api().call(pending["method"], pending["path"], pending["body"])
        after_page = pending.get("after_page")
        toast = pending.get("toast")
        st.session_state.pending = None
        st.session_state.last_error = None
        if toast:
            st.session_state.toast_msg = toast
        if after_page:
            st.switch_page(after_page)
        else:
            st.rerun()
    except LocalAPIError as exc:
        # Clear lock immediately on definitive 4xx rejections so the UI never freezes.
        if exc.status_code is not None and 400 <= exc.status_code < 500:
            st.session_state.pending = None
        st.session_state.last_error = str(exc)
        st.error(f"İstek hatası: {exc}")


def render_pending_banner(key_prefix: str = "hdr") -> None:
    if st.session_state.get("pending") is None:
        return
    st.warning(
        "Önceki isteğin sonucu kesinleşmedi. Aynı istek kimliğiyle yeniden dene veya kilidi açıp devam et."
    )
    c1, c2 = st.columns(2)
    if c1.button("Bekleyen isteği yeniden dene", key=f"{key_prefix}_retry_pending", use_container_width=True):
        send_pending()
    if c2.button("Kilidi aç ve devam et", key=f"{key_prefix}_drop_pending", type="primary", use_container_width=True):
        st.session_state.pending = None
        st.session_state.last_error = None
        st.rerun()


def load_export(cid: str) -> dict | None:
    try:
        return api().call("GET", f"/v1/conversations/{cid}/export")
    except LocalAPIError as exc:
        st.error(str(exc))
        return None


def load_context_analysis(cid: str) -> dict | None:
    if not cid:
        return None
    try:
        return api().call("GET", f"/v1/conversations/{cid}/context/analysis")
    except LocalAPIError:
        return None


def require_conversation() -> tuple[str, dict]:
    ctx = view()
    if not ctx.get("api_ok"):
        st.error("Yerel API erişilemiyor: " + str(ctx.get("api_error", "")))
        footer()
        st.stop()
    cid = ctx.get("cid")
    data = ctx.get("data")
    if not cid or not data:
        st.info("Başlamak için Akıllı sohbet sayfasından yeni bir konuşma oluştur.")
        footer()
        st.stop()
    return cid, data


def _on_theme_change() -> None:
    st.session_state.theme_pref = st.session_state.get("w_theme") or "dark"


def page_header(code: str, title: str) -> None:
    left, right, info_col = st.columns([3, 1.7, 0.9], vertical_alignment="bottom")
    with left:
        html(
            f"<div class='if-top'><small>{safe_html(code)}</small>"
            f"<h1>{safe_html(title)}</h1></div>"
        )
    with right:
        st.segmented_control(
            "Tema",
            ["light", "dark", "auto"],
            format_func=THEME_LABELS.get,
            key="w_theme",
            default=st.session_state.theme_pref,
            label_visibility="collapsed",
            on_change=_on_theme_change,
        )
    with info_col:
        with st.popover("Yerel Mod", use_container_width=True):
            st.caption(
                "Veriler yalnızca bu cihazda kalır. Öğrenme yalnız açık izinle "
                "yerel öneri sıralamasını değiştirir; model eğitilmez."
            )
    toast_msg = st.session_state.get("toast_msg")
    if toast_msg:
        st.session_state.toast_msg = None
        st.toast(toast_msg)
    last_err = st.session_state.get("last_error")
    if last_err and st.session_state.pending is None:
        st.session_state.last_error = None
        st.error(f"İşlem hatası: {last_err}")
    render_pending_banner("hdr")


def intent_badge(key: str) -> None:
    safe_cls = "".join(ch for ch in str(key) if ch.isalnum() or ch == "_")
    html(f"<span class='if-badge if-intent-{safe_cls}'>{safe_html(intent_label(key))}</span>")


def stacked_bar(part_a: int, part_b: int, total: int, label_a: str, label_b: str) -> None:
    cap = max(int(total), 1)
    a_val = max(0, int(part_a))
    b_val = max(0, int(part_b))
    used = a_val + b_val
    over = used > cap
    a_pct = min(100.0, (a_val / cap) * 100.0)
    b_pct = min(max(0.0, 100.0 - a_pct), (b_val / cap) * 100.0)
    cls = "if-stack over" if over else "if-stack"
    rem = max(0, cap - used)
    usage_pct = (used / cap) * 100.0
    alert_html = (
        f"<div class='if-alert-danger'>Limit aşıldı! {used} / {cap} token</div>"
        if over
        else f"<div class='if-alert-ok'>Bütçe dengeli · Kapasite kullanımı %{usage_pct:.1f}</div>"
    )
    html(
        f"<div class='{cls}'>"
        f"<i style='width:{a_pct:.1f}%;background:var(--if-crel)'></i>"
        f"<i style='width:{b_pct:.1f}%;background:var(--if-caff)'></i>"
        "</div>"
        "<div class='if-legend'>"
        f"<span class='if-legend-item'><i class='if-legend-dot' style='background:var(--if-crel)'></i>{safe_html(label_a)}: <b class='num'>{a_val}</b></span>"
        f"<span class='if-legend-item'><i class='if-legend-dot' style='background:var(--if-caff)'></i>{safe_html(label_b)}: <b class='num'>{b_val}</b></span>"
        f"<span class='if-legend-item'><i class='if-legend-dot' style='background:var(--if-button)'></i>Kalan: <b class='num'>{rem}</b></span>"
        "</div>"
        + alert_html
    )


def budget_4lane_bar(budget: dict | None) -> None:
    lanes = (
        ("system_fidelity", "Sistem & Sadakat Kısıtları", "var(--if-cnov)"),
        ("chat_context", "Sohbet Bağlamı", "var(--if-crel)"),
        ("prompt_expansion", "Prompt Genişletme", "var(--if-caff)"),
        ("response_reserve", "Yanıt Rezervi", "var(--if-clrn)"),
    )
    if not isinstance(budget, dict) or not budget:
        legend_empty = "".join(
            f"<span class='if-b4-item'><i class='if-b4-dot' style='background:{color}'></i>"
            f"{safe_html(label)}: <b>-</b></span>"
            for _, label, color in lanes
        )
        html(
            "<div class='if-b4-wrap if-panel-soft'>"
            "<div class='if-b4-head'><span>ADAPTİF BÜTÇE · <b>-</b></span><span>N_CTX: <b>-</b></span></div>"
            "<div class='if-b4-bar'></div>"
            f"<div class='if-b4-legend'>{legend_empty}</div>"
            "</div>"
        )
        return

    segments = budget.get("segments") if isinstance(budget.get("segments"), dict) else {}
    percentages = budget.get("percentages") if isinstance(budget.get("percentages"), dict) else {}
    mode_raw = budget.get("mode")
    mode_lbl = BUDGET_MODE_LABELS.get(str(mode_raw), dash(mode_raw)) if mode_raw is not None else "-"
    intent_raw = budget.get("intent")
    intent_lbl = intent_label(str(intent_raw)) if intent_raw else "-"
    n_ctx_raw = budget.get("n_ctx")
    n_ctx_val = int(n_ctx_raw) if isinstance(n_ctx_raw, (int, float)) and n_ctx_raw > 0 else None
    n_ctx_txt = f"{n_ctx_val} tok" if n_ctx_val is not None else "-"

    raw_pcts: list[float] = []
    for key, _, _ in lanes:
        p = percentages.get(key)
        if isinstance(p, (int, float)):
            raw_pcts.append(max(0.0, float(p)))
        else:
            s = segments.get(key)
            if isinstance(s, (int, float)) and n_ctx_val:
                raw_pcts.append(max(0.0, (float(s) / n_ctx_val) * 100.0))
            else:
                raw_pcts.append(0.0)

    pct_sum = sum(raw_pcts)
    scale = (100.0 / pct_sum) if pct_sum > 100.0 else 1.0

    bar_parts: list[str] = []
    legend_parts: list[str] = []
    for (key, label, color), pct in zip(lanes, raw_pcts):
        width = pct * scale
        if width > 0:
            bar_parts.append(f"<i style='width:{width:.2f}%;background:{color}'></i>")
        seg_val = segments.get(key)
        pct_val = percentages.get(key)
        tok_txt = f"{int(seg_val)}" if isinstance(seg_val, (int, float)) else "-"
        pct_txt = f"%{float(pct_val):.1f}" if isinstance(pct_val, (int, float)) else (f"%{pct:.1f}" if n_ctx_val and isinstance(seg_val, (int, float)) else "-")
        legend_parts.append(
            f"<span class='if-b4-item'><i class='if-b4-dot' style='background:{color}'></i>"
            f"{safe_html(label)}: <b>{safe_html(tok_txt)}</b> ({safe_html(pct_txt)})</span>"
        )

    html(
        "<div class='if-b4-wrap if-panel-soft'>"
        f"<div class='if-b4-head'><span><b>{safe_html(mode_lbl)}</b> · Niyet: <b>{safe_html(intent_lbl)}</b></span>"
        f"<span>Toplam: <b>{safe_html(n_ctx_txt)}</b></span></div>"
        f"<div class='if-b4-bar'>{''.join(bar_parts)}</div>"
        f"<div class='if-b4-legend'>{''.join(legend_parts)}</div>"
        "</div>"
    )


def fidelity_meter_html(fidelity: dict | None) -> str:
    if not isinstance(fidelity, dict) or not fidelity:
        return (
            "<div class='if-fid-meter if-panel-soft'>"
            "<div class='if-card-head'><small>CONTEXT FIDELITY GUARD</small>"
            "<span class='if-fid-ok'>-</span></div>"
            "<div class='if-fid-bar'><i style='width:0%;background:var(--if-muted)'></i></div>"
            "<small>Korunan: <b>-</b> · Düşen: <b>-</b></small>"
            "</div>"
        )

    score_raw = fidelity.get("score_pct")
    total_raw = fidelity.get("total_items")
    preserved_raw = fidelity.get("preserved_count")
    dropped_raw = fidelity.get("dropped_count")

    has_score = isinstance(score_raw, (int, float))
    pct = max(0.0, min(100.0, float(score_raw))) if has_score else 0.0
    score_txt = f"%{pct:.1f}" if has_score else "-"
    dropped_num = int(dropped_raw) if isinstance(dropped_raw, (int, float)) else 0
    preserved_txt = str(int(preserved_raw)) if isinstance(preserved_raw, (int, float)) else "-"
    dropped_txt = str(dropped_num) if isinstance(dropped_raw, (int, float)) else "-"
    total_txt = str(int(total_raw)) if isinstance(total_raw, (int, float)) else "-"

    if not has_score:
        badge_cls, fill_color, status_txt = "if-fid-ok", "var(--if-muted)", "-"
    elif dropped_num == 0 and pct >= 90.0:
        badge_cls, fill_color, status_txt = "if-fid-ok", "var(--if-ok)", f"{score_txt} · Tam Koruma"
    elif pct >= 65.0:
        badge_cls, fill_color, status_txt = "if-fid-warn", "var(--if-warn)", f"{score_txt} · Kısmi Kayıp"
    else:
        badge_cls, fill_color, status_txt = "if-fid-drop", "var(--if-danger)", f"{score_txt} · Kritik Kayıp"

    return (
        "<div class='if-fid-meter if-panel-soft'>"
        "<div class='if-card-head'><small>CONTEXT FIDELITY GUARD</small>"
        f"<span class='{badge_cls}'>{safe_html(status_txt)}</span></div>"
        f"<div class='if-fid-bar'><i style='width:{pct:.1f}%;background:{fill_color}'></i></div>"
        f"<small>Toplam: <b>{safe_html(total_txt)}</b> · Korunan: <b>{safe_html(preserved_txt)}</b> · "
        f"Pencere Dışı: <b>{safe_html(dropped_txt)}</b></small>"
        "</div>"
    )


def ranking_bar(weights: dict | None) -> None:
    if not weights:
        st.caption("Sıralama ağırlıkları henüz backend tarafından raporlanmadı.")
        return
    items = (
        ("relevance", "Bağlam", "var(--if-crel)"),
        ("intent_affinity", "Niyet", "var(--if-caff)"),
        ("learned", "Öğrenme", "var(--if-clrn)"),
        ("novelty", "Yenilik", "var(--if-cnov)"),
    )
    total = sum(max(0.0, float(weights.get(k, 0.0))) for k, _, _ in items) or 1.0
    segs = []
    legends = []
    for key, label, color in items:
        pct = (max(0.0, float(weights.get(key, 0.0))) / total) * 100.0
        segs.append(f"<i style='width:{pct:.1f}%;background:{color}'></i>")
        legends.append(
            f"<span class='if-legend-item'><i class='if-legend-dot' style='background:{color}'></i>"
            f"{safe_html(label)}: <b class='num'>%{pct:.1f}</b></span>"
        )
    html(f"<div class='if-stack'>{''.join(segs)}</div><div class='if-legend'>{''.join(legends)}</div>")


def tile_html(label: str, value: object, note: str = "") -> str:
    return (
        f"<div class='if-panel'><small>{safe_html(label)}</small>"
        f"<div class='if-metric'>{safe_html(dash(value))}</div>"
        f"<small>{safe_html(note)}</small></div>"
    )


def tile(label: str, value: object, note: str = "") -> None:
    html(tile_html(label, value, note))


def tiles(items: list[tuple[str, object, str]]) -> None:
    for start in range(0, len(items), 3):
        chunk = items[start : start + 3]
        cols = st.columns(3)
        for col, (label, value, note) in zip(cols, chunk):
            with col:
                tile(label, value, note)


def bar(value: float) -> None:
    pct = max(0.0, min(100.0, float(value) * 100.0))
    html(f"<div class='if-bar'><i style='width:{pct:.1f}%'></i></div>")


def line(left: object, right: object) -> None:
    html(
        f"<div class='if-line'><span>{safe_html(left)}</span>"
        f"<small>{safe_html(dash(right))}</small></div>"
    )


def sparkbar_html(features: dict | None) -> str:
    feat = features or {}
    contrib = feat.get("contributions")
    if not isinstance(contrib, dict):
        w = feat.get("weights") or {"relevance": 0.3, "intent_affinity": 0.25, "learned": 0.35, "novelty": 0.1}
        contrib = {
            "relevance": float(w.get("relevance", 0.3)) * float(feat.get("relevance", 0.0)),
            "intent_affinity": float(w.get("intent_affinity", 0.25)) * float(feat.get("intent_affinity", 0.0)),
            "learned": float(w.get("learned", 0.35)) * float(feat.get("learned", 0.0)),
            "novelty": float(w.get("novelty", 0.1)) * float(feat.get("novelty", 0.0)),
        }
    total = sum(max(0.0, float(v)) for v in contrib.values()) or 1.0
    segs = (
        ("relevance", "var(--if-crel)"),
        ("intent_affinity", "var(--if-caff)"),
        ("learned", "var(--if-clrn)"),
        ("novelty", "var(--if-cnov)"),
    )
    spans = "".join(
        f"<span style='width:{(max(0.0, float(contrib.get(k, 0.0))) / total) * 100:.1f}%;background:{color}'></span>"
        for k, color in segs
    )
    return f"<div class='if-sparkbar'>{spans}</div>"


def pill(text: object, accent: bool = False) -> None:
    cls = "if-pill if-pill-accent" if accent else "if-pill"
    html(f"<span class='{cls}'>{safe_html(text)}</span>")


def footer() -> None:
    html(
        "<div class='if-footer'>IntentFlow · ACPQE-2B · Yerel Streamlit arayüzü · "
        "Veriler cihazınızda kalır; dış ağ bağlantısı kullanılmaz.</div>"
    )
