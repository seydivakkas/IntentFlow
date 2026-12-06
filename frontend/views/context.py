"""P02 · Bağlam ve niyet analizi (M01 / M02)."""
from __future__ import annotations

import streamlit as st
from frontend.common import bar, footer, load_export, page_header, require_conversation, settings, tiles
from frontend.formatting import find_prediction, find_snapshot, intent_label, short_hash

page_header("P02 · M01 / M02", "Bağlam ve niyet analizi")
cid, data = require_conversation()
cfg = settings()

export = load_export(cid)
latest = data.get("latest")
turn_id = latest["turn_id"] if latest else None
snap = find_snapshot(export, turn_id)

if not snap:
    st.info("Henüz tamamlanmış bir tur yok.")
    footer()
    st.stop()

snap_data = snap.get("data") or {}
pred = find_prediction(export, snap.get("id"))
pred_data = pred.get("data") if pred else {}

token_count = snap_data.get("token_count", snap.get("token_count", 0))
truncated_note = "Kırpıldı" if snap_data.get("truncated") else "Bütçe içinde"
current_intent = intent_label(pred_data.get("current", "—")) if pred_data else "—"
next_intent = intent_label(pred_data.get("next_intent", "—")) if pred_data else "—"
source_note = str(pred_data.get("source", "—")) if pred_data else "—"

tiles([
    ("Bağlam token'ı", f"{token_count} / {cfg.MAX_CONTEXT_TOKENS}", truncated_note),
    ("Mevcut niyet", current_intent, source_note),
    ("Sonraki niyet", next_intent, "M02"),
])

with st.container(border=True):
    st.subheader("Context Snapshot")
    src_ids = snap_data.get("source_message_ids") or []
    st.caption(f"{len(src_ids)} kaynak mesaj · hash {short_hash(snap.get('hash', ''))}")
    summary = snap_data.get("summary")
    if summary:
        st.caption("Özet")
        st.text(summary)
    lines = []
    for item in snap_data.get("history") or []:
        lines.append(f"{item.get('role', 'user')}: {item.get('content', '')}")
    if snap_data.get("current_query"):
        lines.append(f"user: {snap_data['current_query']}")
    if snap_data.get("answer"):
        lines.append(f"assistant: {snap_data['answer']}")
    st.code("\n".join(lines) if lines else "Bağlam kaydı boş.", language=None, wrap_lines=True)

with st.container(border=True):
    st.subheader("Niyet güveni")
    confidence = float(pred_data.get("confidence", 0.0)) if pred_data else 0.0
    st.caption(f"Güven skoru: {confidence:.2f} · Kaynak: {source_note}")
    bar(confidence)
    st.caption("Niyet eşiği backend'de sabittir; arayüzden değiştirilmez.")
    if pred_data and pred_data.get("features") is not None:
        with st.expander("Niyet özellikleri"):
            st.json(pred_data["features"])

footer()
