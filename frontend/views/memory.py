"""P05 · Davranışsal bellek (M06)."""
from __future__ import annotations

import json
import streamlit as st
from acpqe.contracts import INTENTS
from backend.client import LocalAPIError
from frontend.common import (
    api,
    footer,
    html,
    load_export,
    page_header,
    require_conversation,
    submit,
    tiles,
)
from frontend.formatting import EVENT_LABELS, event_counts, intent_label, safe_html

page_header("P05 · M06", "Davranışsal bellek")
cid, data = require_conversation()
busy = st.session_state.pending is not None

convo = data["conversation"]
enabled = bool(convo["consent"])
epoch = int(convo["learning_epoch"])
export = load_export(cid) or {}
events = export.get("behavior_events") or []
current_events = [e for e in events if e.get("epoch") == epoch]

with st.container(border=True):
    left, right = st.columns([3, 1], vertical_alignment="center")
    with left:
        st.subheader("Davranışsal öğrenme")
        st.caption(
            "Yalnız bu konuşmada, yerel; model ağırlıkları değişmez. Açma/kapama yeni dönem başlatır."
        )
    with right:
        btn_label = "Öğrenmeyi kapat" if enabled else "Öğrenmeyi etkinleştir"
        btn_type = "secondary" if enabled else "primary"
        if st.button(btn_label, type=btn_type, disabled=busy, use_container_width=True):
            new_state = not enabled
            st.session_state.last_consent = new_state
            submit(
                "POST",
                f"/v1/conversations/{cid}/learning/reset",
                {"consent": new_state},
                toast="Öğrenme etkinleştirildi." if new_state else "Öğrenme kapatıldı.",
            )

tiles([
    ("Gösterim", sum(1 for e in current_events if e.get("event_type") == "impression"), f"Dönem {epoch}"),
    ("Tıklama", sum(1 for e in current_events if e.get("event_type") == "click"), f"Dönem {epoch}"),
    ("Dönem", epoch, "Aktif öğrenme dönemi"),
])

counts = event_counts(events, epoch)
with st.container(border=True):
    st.subheader(f"Niyet tercihleri ({len(INTENTS)} kategori)")
    for key in INTENTS:
        s = counts[key]
        safe_cls = "".join(ch for ch in key if ch.isalnum() or ch == "_")
        html(
            "<div class='if-line'>"
            f"<span class='if-badge if-intent-{safe_cls}'>{safe_html(intent_label(key))}</span>"
            f"<small class='num'>{s['impressions']} gösterim · {s['clicks'] + s['likes']} olumlu · {s['dislikes']} olumsuz</small>"
            "</div>"
        )

with st.container(border=True):
    st.subheader("Olay geçmişi")
    if current_events:
        rows = [
            {
                "Zaman": str(e.get("created_at", ""))[11:19],
                "Niyet": intent_label(e.get("intent", "")),
                "Olay": EVENT_LABELS.get(e.get("event_type", ""), str(e.get("event_type", ""))),
            }
            for e in reversed(current_events[-15:])
        ]
        st.table(rows)
    else:
        st.caption("Henüz olay yok.")

c1, c2, c3 = st.columns(3)
with c1:
    if st.button("Öğrenmeyi sıfırla", disabled=busy, use_container_width=True):
        submit(
            "POST",
            f"/v1/conversations/{cid}/learning/reset",
            {"consent": enabled},
            toast="Öğrenme dönemi sıfırlandı.",
        )
with c2:
    st.download_button(
        "Olayları JSON indir",
        json.dumps(export, ensure_ascii=False, indent=2),
        file_name="intentflow-conversation.json",
        mime="application/json",
        use_container_width=True,
    )
with c3:
    if st.button("Öğrenme ayarları", use_container_width=True):
        st.switch_page("views/settings.py")

with st.container(border=True):
    st.subheader("Konuşmayı sil")
    confirm = st.checkbox("Bu konuşmayı ve bağlı verileri silmeyi onayla", key="delete_" + cid)
    if st.button("Konuşmayı sil", disabled=not confirm or busy):
        try:
            api().call("DELETE", f"/v1/conversations/{cid}")
            st.session_state.cid = None
            st.rerun()
        except LocalAPIError as exc:
            st.error(str(exc))

footer()
