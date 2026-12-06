"""P02 · Bağlam ve niyet analizi (M01 / M02)."""
from __future__ import annotations

import json
import streamlit as st
from frontend.common import active_config, bar, footer, load_export, page_header, require_conversation, tiles
from frontend.formatting import dash, find_prediction, find_snapshot, intent_label, short_hash

page_header("P02 · M01 / M02", "Bağlam ve niyet analizi")
cid, data = require_conversation()
cfg = active_config()

export = load_export(cid)
latest = data.get("latest")
turn_id = latest["turn_id"] if latest else None
snap = find_snapshot(export, turn_id)

if not snap:
    tiles([
        ("Bağlam token'ı", "-", "Henüz tur yok"),
        ("Mevcut niyet", "-", "Henüz tur yok"),
        ("Sonraki niyet", "-", "Henüz tur yok"),
    ])
    st.info("Henüz tamamlanmış bir tur yok.")
    footer()
    st.stop()

snap_data = snap.get("data") or {}
pred = find_prediction(export, snap.get("id"))
pred_data = pred.get("data") if pred else {}

token_count = snap_data.get("token_count", snap.get("token_count"))
max_ctx = cfg.get("MAX_CONTEXT_TOKENS")
budget_text = f"{token_count} / {max_ctx}" if (token_count is not None and max_ctx is not None) else dash(token_count)
truncated_note = "Kırpıldı" if snap_data.get("truncated") else "Bütçe içinde"
current_intent = intent_label(pred_data.get("current", "")) if pred_data else "-"
next_intent = intent_label(pred_data.get("next_intent", "")) if pred_data else "-"
source_note = dash(pred_data.get("source")) if pred_data else "-"

tiles([
    ("Bağlam token'ı", budget_text, truncated_note),
    ("Mevcut niyet", current_intent, source_note),
    ("Sonraki niyet", next_intent, "M02"),
])

with st.container(border=True):
    st.subheader("Context Snapshot")
    src_ids = snap_data.get("source_message_ids") or []
    st.caption(f"{len(src_ids)} kaynak mesaj · hash {short_hash(snap.get('hash', ''))}")
    lines = []
    for item in snap_data.get("history") or []:
        lines.append(f"{item.get('role', 'user')}: {item.get('content', '')}")
    if snap_data.get("current_query"):
        lines.append(f"user: {snap_data['current_query']}")
    if snap_data.get("answer"):
        lines.append(f"assistant: {snap_data['answer']}")
    st.code("\n".join(lines) if lines else "-", language=None, wrap_lines=True)

    raw_summary = snap_data.get("summary")
    if isinstance(raw_summary, str) and raw_summary.startswith("{"):
        try:
            parsed_summary = json.loads(raw_summary)
            beh = parsed_summary.get("behavior_summary")
            if isinstance(beh, dict) and beh:
                with st.expander("Bağlama eklenen davranış özeti"):
                    st.json(beh)
        except ValueError:
            pass

with st.container(border=True):
    st.subheader("Niyet güveni")
    confidence = float(pred_data.get("confidence", 0.0)) if pred_data and pred_data.get("confidence") is not None else None
    threshold = cfg.get("intent_threshold")
    conf_txt = f"{confidence:.2f}" if confidence is not None else "-"
    thr_txt = f"{float(threshold):.2f}" if threshold is not None else "-"
    st.caption(f"Güven skoru: {conf_txt} · Aktif eşik: {thr_txt} · Kaynak: {source_note}")
    bar(confidence if confidence is not None else 0.0)
    if st.button("Bağlam ve eşik ayarlarını düzenle"):
        st.switch_page("views/settings.py")
    if pred_data and pred_data.get("features") is not None:
        with st.expander("Niyet özellikleri"):
            st.json(pred_data["features"])

footer()
