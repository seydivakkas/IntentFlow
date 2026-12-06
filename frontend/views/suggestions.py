"""P03 · Öneri ve sıralama laboratuvarı (M03 / M04)."""
from __future__ import annotations

from uuid import uuid4
import streamlit as st
from frontend.common import (
    bar,
    footer,
    html,
    intent_badge,
    page_header,
    ranking_bar,
    require_conversation,
    submit,
    tiles,
    view,
)
from frontend.formatting import dash, safe_html

page_header("P03 · M03 / M04", "Öneri ve sıralama laboratuvarı")
cid, data = require_conversation()
runtime = ((view().get("health") or {}).get("runtime")) or {}

latest = data.get("latest")
enabled = bool(data["conversation"]["consent"])
busy = st.session_state.pending is not None

suggestions = (latest or {}).get("suggestions") or []
first_features = suggestions[0].get("features") if suggestions else {}
weights_version = dash((first_features or {}).get("weights_version") or runtime.get("ranking_version"))
min_obs = dash((first_features or {}).get("minimum_observations") or runtime.get("minimum_observations"))
weights = (first_features or {}).get("weights") or runtime.get("ranking_weights")

tiles([
    ("Aday", len(suggestions) if suggestions else "-", "Başarılı turda sabit 3"),
    ("Ranking", weights_version, "Dinamik ağırlıklı skor"),
    ("Öğrenme", "Açık" if enabled else "Kapalı", "Yalnız bu konuşmada"),
])

with st.container(border=True):
    h_l, h_r = st.columns([3, 1.2], vertical_alignment="center")
    with h_l:
        st.subheader("Aktif Sıralama Ağırlıkları")
    with h_r:
        if st.button("Ağırlıkları düzenle", use_container_width=True):
            st.switch_page("views/settings.py")
    ranking_bar(weights)
    st.caption(f"Sürüm: {weights_version} · Minimum gözlem: {min_obs}")

if not latest or latest.get("status") != "complete" or not suggestions:
    st.info("Henüz tamamlanmış öneri seti yok.")
    footer()
    st.stop()

for card in suggestions:
    features = card.get("features") or {}
    with st.container(border=True):
        intent_badge(card["intent"])
        html(
            "<div class='if-line'>"
            f"<strong>#{safe_html(card['rank'])} · {safe_html(card['label'])}</strong>"
            f"<span class='if-accent if-score'><strong>{card['score']:.3f}</strong></span>"
            "</div>"
        )
        st.caption(f"Kaynak: {dash(card.get('source'))} · Gözlem sayısı: {dash(features.get('observations'))}")
        c_left, c_right = st.columns(2)
        items = (
            ("Bağlam uygunluğu", "relevance"),
            ("Niyet uygunluğu", "intent_affinity"),
            ("Öğrenilmiş tercih", "learned"),
            ("Yenilik", "novelty"),
        )
        for idx, (title, key) in enumerate(items):
            target_col = c_left if idx % 2 == 0 else c_right
            with target_col:
                val = float(features.get(key, 0.0))
                st.caption(f"{title}: {val:.2f}")
                bar(val)
        c1, c2, c3 = st.columns([2, 1, 1])
        if c1.button(
            "Öneriyi çalıştır",
            key="lab_exec_" + card["id"],
            type="primary",
            disabled=busy,
            use_container_width=True,
        ):
            submit(
                "POST",
                f"/v1/conversations/{cid}/suggestions/{card['id']}/execute",
                {"request_key": uuid4().hex},
                after_page="views/chat.py",
            )
        if c2.button(
            "Uygun",
            key="lab_like_" + card["id"],
            disabled=busy or not enabled,
            use_container_width=True,
        ):
            submit(
                "POST",
                "/v1/feedback",
                {"conversation_id": cid, "suggestion_id": card["id"], "rating": 1},
                toast="Geri bildirim kaydedildi.",
            )
        if c3.button(
            "Uygun değil",
            key="lab_dislike_" + card["id"],
            disabled=busy or not enabled,
            use_container_width=True,
        ):
            submit(
                "POST",
                "/v1/feedback",
                {"conversation_id": cid, "suggestion_id": card["id"], "rating": -1},
                toast="Geri bildirim kaydedildi.",
            )

footer()
