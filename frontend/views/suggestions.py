"""P03 · Öneri ve sıralama laboratuvarı (M03 / M04)."""
from __future__ import annotations

from uuid import uuid4
import streamlit as st
from frontend.common import bar, footer, html, page_header, require_conversation, submit, tiles
from frontend.formatting import intent_label, safe_html

page_header("P03 · M03 / M04", "Öneri ve sıralama laboratuvarı")
cid, data = require_conversation()

latest = data.get("latest")
enabled = bool(data["conversation"]["consent"])
busy = st.session_state.pending is not None

if not latest or latest.get("status") != "complete" or not latest.get("suggestions"):
    st.info("Henüz tamamlanmış öneri seti yok.")
    footer()
    st.stop()

suggestions = latest["suggestions"]
first_features = suggestions[0].get("features") or {}
weights_version = first_features.get("weights_version", "rank.v1")
min_obs = first_features.get("minimum_observations", 3)

tiles([
    ("Aday", len(suggestions), "Başarılı turda sabit üç"),
    ("Ranking", weights_version, "Backend deterministik skor"),
    ("Öğrenme", "Açık" if enabled else "Kapalı", "Yalnız bu konuşmada"),
])

with st.container(border=True):
    st.subheader("Aktif ağırlıklar")
    st.caption(
        f"{weights_version} · ağırlıklar backend'de sabittir, arayüzden değiştirilemez; "
        f"minimum gözlem {min_obs}."
    )

for card in suggestions:
    features = card.get("features") or {}
    with st.container(border=True):
        html(
            "<div class='if-line'>"
            f"<strong>#{safe_html(card['rank'])} · {safe_html(card['label'])}</strong>"
            f"<span class='if-accent'><strong>{card['score']:.3f}</strong></span>"
            "</div>"
        )
        st.caption(f"{intent_label(card['intent'])} · {card.get('source', '—')}")
        for title, key in (
            ("Bağlam uygunluğu", "relevance"),
            ("Niyet uygunluğu", "intent_affinity"),
            ("Öğrenilmiş tercih", "learned"),
            ("Yenilik", "novelty"),
        ):
            val = float(features.get(key, 0.0))
            st.caption(f"{title}: {val:.2f}")
            bar(val)
        st.caption(f"Gözlem sayısı: {features.get('observations', 0)}")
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
            )

footer()
