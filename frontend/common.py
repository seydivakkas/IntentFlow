"""Shared Streamlit helpers for the IntentFlow Studio UI."""
from __future__ import annotations

import os
from pathlib import Path
import streamlit as st
from backend.client import Client, LocalAPIError
from llm.config import Settings
from frontend.formatting import safe_html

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


def html(markup: str) -> None:
    """Render trusted HTML markup; dynamic values must be passed through safe_html."""
    st.markdown(markup, unsafe_allow_html=True)


def view() -> dict:
    return st.session_state.get("view", {})


def submit(method: str, path: str, body=None, after_page: str | None = None) -> None:
    st.session_state.pending = {
        "method": method,
        "path": path,
        "body": body,
        "after_page": after_page,
    }
    send_pending()


def send_pending() -> None:
    pending = st.session_state.pending
    if pending is None:
        return
    try:
        with st.spinner("Yerel Qwen3.5-2B çalışıyor..."):
            api().call(pending["method"], pending["path"], pending["body"])
        after_page = pending.get("after_page")
        st.session_state.pending = None
        if after_page:
            st.switch_page(after_page)
        else:
            st.rerun()
    except LocalAPIError as exc:
        st.error(str(exc))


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
    left, right = st.columns([3, 2], vertical_alignment="bottom")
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
    html(
        "<div class='if-notice'>Veriler yalnızca bu cihazda kalır. "
        "Öğrenme yalnız açık izinle yerel öneri sıralamasını değiştirir; model eğitilmez.</div>"
    )
    if st.session_state.pending is not None:
        st.warning(
            "Önceki isteğin sonucu kesinleşmedi. Aynı istek kimliğiyle yeniden dene veya konuşmayı yenile."
        )
        c1, c2 = st.columns(2)
        if c1.button("Bekleyen isteği yeniden dene"):
            send_pending()
        if c2.button("Bekleyen isteği bırak ve yenile"):
            st.session_state.pending = None
            st.rerun()


def tile_html(label: str, value: object, note: str = "") -> str:
    return (
        f"<div class='if-panel'><small>{safe_html(label)}</small>"
        f"<div class='if-metric'>{safe_html(value)}</div>"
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
        f"<small>{safe_html(right)}</small></div>"
    )


def pill(text: object) -> None:
    html(f"<span class='if-pill'>{safe_html(text)}</span>")


def footer() -> None:
    html(
        "<div class='if-footer'>IntentFlow · ACPQE-2B · Yerel Streamlit arayüzü · "
        "Veriler cihazınızda kalır; dış ağ bağlantısı kullanılmaz.</div>"
    )
