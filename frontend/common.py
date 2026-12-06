"""Shared Streamlit helpers for the IntentFlow Studio UI."""
from __future__ import annotations

import os
from pathlib import Path
import streamlit as st
from backend.client import Client, LocalAPIError
from llm.config import Settings
from frontend.formatting import dash, intent_label, model_display_name, safe_html

THEME_LABELS = {"light": "Gündüz", "dark": "Gece", "auto": "Sistem"}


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
