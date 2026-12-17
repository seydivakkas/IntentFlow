"""P02 · Bağlam ve niyet analizi (M01 / M02) — Context Engineering stüdyosu."""
from __future__ import annotations

import json
import streamlit as st
from backend.client import LocalAPIError
from frontend.common import (
    COMPRESSION_LABELS,
    STRATEGY_LABELS,
    active_config,
    api,
    bar,
    budget_4lane_bar,
    fidelity_meter_html,
    footer,
    html,
    load_context_analysis,
    load_export,
    page_header,
    pill,
    require_conversation,
    tiles,
)
from frontend.formatting import dash, find_prediction, find_snapshot, intent_label, safe_html, short_hash

_STRATEGIES = ("sliding_window", "anchor_recent", "semantic_weighted", "hierarchical_tree")
_COMPRESSIONS = ("none", "extractive", "abstractive")
_KIND_LABELS = {
    "formula": "Formül",
    "complexity": "Karmaşıklık",
    "code": "Kod",
    "constraint": "Kısıt",
}


def _apply_config_patch(patch: dict, toast_msg: str) -> None:
    try:
        api().call("PUT", "/v1/config", patch)
        st.session_state["p02_synced_hash"] = ""
        st.session_state.toast_msg = toast_msg
        st.rerun()
    except LocalAPIError as exc:
        st.error("Yapılandırma güncellenemedi: " + str(exc))


def _toggle_pin(conv_id: str, message_id: str, pinned: bool) -> None:
    try:
        api().call("POST", f"/v1/conversations/{conv_id}/messages/{message_id}/pin", {"pinned": pinned})
        st.session_state.toast_msg = "Mesaj çıpa olarak sabitlendi." if pinned else "Mesaj sabitlemesi kaldırıldı."
        st.rerun()
    except LocalAPIError as exc:
        st.error("Sabitleme güncellenemedi: " + str(exc))


def _inject_term(conv_id: str, term: str, action: str) -> None:
    try:
        api().call("POST", f"/v1/conversations/{conv_id}/fidelity/inject", {"term": term, "action": action})
        st.session_state.toast_msg = (
            f"'{term}' Sadakat Kalkanı'na eklendi." if action == "add" else f"'{term}' Sadakat Kalkanı'ndan kaldırıldı."
        )
        st.rerun()
    except LocalAPIError as exc:
        st.error("Sadakat Kalkanı güncellenemedi: " + str(exc))


page_header("P02 · M01 / M02", "Bağlam ve niyet analizi")
cid, data = require_conversation()
cfg = active_config()

export = load_export(cid)
analysis = load_context_analysis(cid)
latest = data.get("latest")
turn_id = latest["turn_id"] if latest else None
snap = find_snapshot(export, turn_id)

_P02_KEYS = (
    "p02_strategy",
    "p02_window_turns",
    "p02_comp_level",
    "p02_comp_thr",
    "p02_lock_formulas",
    "p02_lock_code",
    "p02_lock_pinned",
)
# Sync P02 draft controls whenever backend config hash changes or Streamlit GC'd widget keys across pages
cfg_hash = str(cfg.get("config_hash", ""))
if st.session_state.get("p02_synced_hash") != cfg_hash or any(k not in st.session_state for k in _P02_KEYS):
    raw_strat = str(cfg.get("context_strategy") or (analysis or {}).get("strategy") or "anchor_recent")
    raw_comp = str(cfg.get("compression_level") or (analysis or {}).get("compression_level") or "none")
    st.session_state["p02_strategy"] = raw_strat if raw_strat in _STRATEGIES else "anchor_recent"
    st.session_state["p02_window_turns"] = max(
        1, min(20, int(cfg.get("sliding_window_turns", (analysis or {}).get("sliding_window_turns", 4))))
    )
    st.session_state["p02_comp_level"] = raw_comp if raw_comp in _COMPRESSIONS else "none"
    st.session_state["p02_comp_thr"] = max(
        30, min(95, int(cfg.get("compression_threshold_pct", (analysis or {}).get("compression_threshold_pct", 75))))
    )
    locks_src = (analysis or {}).get("locks") or {}
    st.session_state["p02_lock_formulas"] = bool(cfg.get("lock_formulas", locks_src.get("formulas", True)))
    st.session_state["p02_lock_code"] = bool(cfg.get("lock_code", locks_src.get("code", True)))
    st.session_state["p02_lock_pinned"] = bool(cfg.get("lock_pinned", locks_src.get("pinned", True)))
    st.session_state["p02_synced_hash"] = cfg_hash

snap_data = (snap or {}).get("data") or {}
pred = find_prediction(export, snap.get("id")) if snap else None
pred_data = pred.get("data") if pred else {}

token_count = snap_data.get("token_count", (snap or {}).get("token_count")) if snap else None
max_ctx = cfg.get("MAX_CONTEXT_TOKENS")
budget_text = f"{token_count} / {max_ctx}" if (token_count is not None and max_ctx is not None) else dash(token_count)
truncated_note = ("Kırpıldı" if snap_data.get("truncated") else "Bütçe içinde") if snap else "Henüz tur yok"
current_intent = intent_label(pred_data.get("current", "")) if pred_data else "-"
next_intent = intent_label(pred_data.get("next_intent", "")) if pred_data else "-"
source_note = dash(pred_data.get("source")) if pred_data else ("Henüz tur yok" if not snap else "-")

fidelity = (analysis or {}).get("fidelity") if isinstance(analysis, dict) else None
fid_score = fidelity.get("score_pct") if isinstance(fidelity, dict) else None
fid_text = f"%{float(fid_score):.1f}" if isinstance(fid_score, (int, float)) else "-"
if isinstance(fidelity, dict):
    tot_items = int(fidelity.get("total_items", 0))
    pres_cnt = int(fidelity.get("preserved_count", 0))
    drop_cnt = int(fidelity.get("dropped_count", 0))
    fid_note = f"{pres_cnt} korunan · {drop_cnt} düşen" if tot_items > 0 else "Çıkarılmış kısıt yok"
else:
    fid_note = "-"

fill_pct = (analysis or {}).get("fill_pct") if isinstance(analysis, dict) else None
fill_text = f"%{float(fill_pct):.1f}" if isinstance(fill_pct, (int, float)) else "-"
comp_thr = (analysis or {}).get("compression_threshold_pct", cfg.get("compression_threshold_pct"))
comp_trig = bool((analysis or {}).get("compression_triggered")) if isinstance(analysis, dict) else False
if comp_thr is not None:
    fill_note = f"Eşik %{comp_thr} · Sıkıştırma aktif" if comp_trig else f"Eşik %{comp_thr}"
else:
    fill_note = "-"

active_strat = (analysis or {}).get("strategy") or cfg.get("context_strategy")
active_comp = (analysis or {}).get("compression_level") or cfg.get("compression_level")

tiles([
    ("Bağlam token'ı", budget_text, truncated_note),
    ("Bağlam Doluluğu (%)", fill_text, fill_note),
    ("Fidelity Skoru (%)", fid_text, fid_note),
    ("Mevcut niyet", current_intent, source_note),
    ("Sonraki niyet", next_intent, "M02" if snap else "Henüz tur yok"),
    ("Aktif topoloji", STRATEGY_LABELS.get(str(active_strat), dash(active_strat)), COMPRESSION_LABELS.get(str(active_comp), dash(active_comp))),
])

# 1) Context Strategy Manager
with st.container(border=True):
    st.subheader("Context Strategy Manager")
    st.caption(
        "Konuşma geçmişinin bağlam penceresine nasıl seçileceğini belirler. "
        "Değişiklikler anında canlı analizde ve sonraki turlarda uygulanır."
    )
    sc1, sc2 = st.columns([2.2, 1.3], vertical_alignment="bottom")
    with sc1:
        st.selectbox(
            "Bağlam topolojisi",
            options=list(_STRATEGIES),
            format_func=lambda k: STRATEGY_LABELS.get(k, k),
            key="p02_strategy",
        )
    with sc2:
        st.slider(
            "Sliding Window tur sayısı",
            min_value=1,
            max_value=20,
            step=1,
            key="p02_window_turns",
        )
    if st.button("Stratejiyi uygula", type="primary", key="p02_apply_strategy"):
        _apply_config_patch(
            {
                "context_strategy": str(st.session_state["p02_strategy"]),
                "sliding_window_turns": int(st.session_state["p02_window_turns"]),
            },
            f"Bağlam topolojisi '{STRATEGY_LABELS.get(str(st.session_state['p02_strategy']), st.session_state['p02_strategy'])}' olarak uygulandı.",
        )

    summary_lines = (analysis or {}).get("preview_summary_lines") or []
    if summary_lines:
        with st.expander(f"Özet / ağaç düğümleri ({len(summary_lines)})"):
            st.code("\n".join(str(line) for line in summary_lines), language=None, wrap_lines=True)

# 2) Adaptive Context Compression
with st.container(border=True):
    st.subheader("Adaptive Context Compression")
    threshold_reached = (
        isinstance(fill_pct, (int, float))
        and isinstance(comp_thr, (int, float))
        and float(fill_pct) >= float(comp_thr)
    )
    active_comp_lbl = COMPRESSION_LABELS.get(str(active_comp), dash(active_comp))
    if comp_trig and threshold_reached:
        pill(f"Otomatik sıkıştırma tetiklendi (Doluluk {fill_text} ≥ %{comp_thr})", accent=True)
    elif comp_trig:
        pill(f"Sıkıştırma aktif ({active_comp_lbl})", accent=True)
    else:
        st.caption(f"Doluluk eşiği %{dash(comp_thr)} aşıldığında seçili sıkıştırma düzeyi devreye girer.")
    cc1, cc2 = st.columns([2.2, 1.3], vertical_alignment="bottom")
    with cc1:
        st.selectbox(
            "Sıkıştırma düzeyi",
            options=list(_COMPRESSIONS),
            format_func=lambda k: COMPRESSION_LABELS.get(k, k),
            key="p02_comp_level",
        )
    with cc2:
        st.slider(
            "Otomatik sıkıştırma doluluk eşiği (%)",
            min_value=30,
            max_value=95,
            step=5,
            key="p02_comp_thr",
        )
    st.caption("Kayıpsız Koruma Kilitleri (sıkıştırmadan muaf tutulacak içerikler)")
    lc1, lc2, lc3 = st.columns(3)
    with lc1:
        st.checkbox("Formüller (LaTeX, O(...))", key="p02_lock_formulas")
    with lc2:
        st.checkbox("Kod blokları", key="p02_lock_code")
    with lc3:
        st.checkbox("Sabitlenen mesajlar", key="p02_lock_pinned")

    if st.button("Sıkıştırma ayarlarını uygula", type="primary", key="p02_apply_compression"):
        _apply_config_patch(
            {
                "compression_level": str(st.session_state["p02_comp_level"]),
                "compression_threshold_pct": int(st.session_state["p02_comp_thr"]),
                "lock_formulas": bool(st.session_state["p02_lock_formulas"]),
                "lock_code": bool(st.session_state["p02_lock_code"]),
                "lock_pinned": bool(st.session_state["p02_lock_pinned"]),
            },
            "Sıkıştırma ve kayıpsız koruma kilitleri güncellendi.",
        )

# 3) 4-Lane Adaptive Budget Allocation
with st.container(border=True):
    st.subheader("4 Şeritli Bütçe Dağılımı")
    budget_4lane_bar((analysis or {}).get("budget") if isinstance(analysis, dict) else None)
    if st.button("Bütçe modunu ve sınırları düzenle (P08)", key="p02_go_budget_settings"):
        st.switch_page("views/settings.py")

# 4) Context Fidelity Guard
with st.container(border=True):
    st.subheader("Context Fidelity Guard (Sadakat Kalkanı)")
    html(fidelity_meter_html(fidelity))
    fid_items = (fidelity or {}).get("items") or [] if isinstance(fidelity, dict) else []
    injected_terms = list((analysis or {}).get("injected_terms") or []) if isinstance(analysis, dict) else []
    seen_terms: set[str] = set()

    dropped_items = [it for it in fid_items if not it.get("in_context") and not it.get("injected")]
    if dropped_items:
        html(
            f"<div class='if-alert-danger'>Dikkat: {len(dropped_items)} kritik formül/kod/kısıt öğesi bağlam penceresi dışına düştü. "
            "Prompt'a kayıpsız geri eklemek için +Ekle / Geri Ekle düğmesini kullanın.</div>"
        )

    if fid_items:
        for idx, item in enumerate(fid_items):
            term = str(item.get("term") or "").strip()
            if not term:
                continue
            seen_terms.add(term)
            kind = str(item.get("kind") or "")
            kind_lbl = _KIND_LABELS.get(kind, dash(kind))
            in_ctx = bool(item.get("in_context"))
            is_inj = bool(item.get("injected")) or (term in injected_terms)

            if is_inj:
                status_html = "<span class='if-fid-ok'>Kalkan aktif</span>"
                chip_cls = "if-fid-chip if-fid-ok"
            elif in_ctx:
                status_html = "<span class='if-fid-ok'>Bağlamda</span>"
                chip_cls = "if-fid-chip"
            else:
                status_html = "<span class='if-fid-drop'>Pencere dışı</span>"
                chip_cls = "if-fid-chip if-fid-drop"

            row_cls = "if-alert-danger" if (not in_ctx and not is_inj) else "if-panel-soft"
            f_left, f_right = st.columns([3.8, 1.4], vertical_alignment="center")
            with f_left:
                html(
                    f"<div class='{row_cls}' style='margin:3px 0;padding:8px 12px'>"
                    f"<div class='if-card-head' style='margin:0'>"
                    f"<div><span class='if-pill'>{safe_html(kind_lbl)}</span> "
                    f"<span class='{chip_cls}'>{safe_html(term)}</span></div>"
                    f"{status_html}"
                    "</div></div>"
                )
            with f_right:
                if is_inj:
                    if st.button("Kaldır", key=f"p02_fid_rm_{idx}", use_container_width=True):
                        _inject_term(cid, term, "remove")
                elif not in_ctx:
                    if st.button("+Ekle / Geri Ekle", type="primary", key=f"p02_fid_add_{idx}", use_container_width=True):
                        _inject_term(cid, term, "add")
                else:
                    if st.button("+Ekle", key=f"p02_fid_add_{idx}", use_container_width=True):
                        _inject_term(cid, term, "add")

    extra_injected = [t for t in injected_terms if t not in seen_terms]
    for e_idx, term in enumerate(extra_injected):
        f_left, f_right = st.columns([3.8, 1.4], vertical_alignment="center")
        with f_left:
            html(
                "<div class='if-panel-soft' style='margin:3px 0;padding:8px 12px'>"
                "<div class='if-card-head' style='margin:0'>"
                f"<div><span class='if-fid-chip'>Kalkan aktif</span> <code>{safe_html(term)}</code></div>"
                "</div></div>"
            )
        with f_right:
            if st.button("Kaldır", key=f"p02_fid_extra_rm_{e_idx}", use_container_width=True):
                _inject_term(cid, term, "remove")

    if not fid_items and not extra_injected:
        st.caption("Konuşmada henüz çıkarılmış formül, karmaşıklık, kod veya kısıt öğesi yok.")

# 5) Message Audit Table
with st.container(border=True):
    st.subheader("Bağlam Denetim Tablosu (Message Audit)")
    audit_rows = (analysis or {}).get("audit_rows") or [] if isinstance(analysis, dict) else []
    if not audit_rows:
        st.caption("Denetlenecek konuşma mesajı henüz yok.")
    else:
        st.caption(f"Toplam {len(audit_rows)} mesaj · Sabitlenen mesajlar tüm topolojilerde çıpa olarak korunur.")
        h1, h2, h3, h4, h5, h6 = st.columns([1.0, 2.7, 1.1, 1.1, 1.5, 1.1])
        h1.caption("TUR / ROL")
        h2.caption("ÖNİZLEME")
        h3.caption("TOKEN / AĞIRLIK")
        h4.caption("DURUM")
        h5.caption("GEREKÇE")
        h6.caption("ÇIPA")

        for idx, row in enumerate(audit_rows):
            mid = str(row.get("message_id") or "")
            turn_idx = dash(row.get("turn_index"))
            role_raw = str(row.get("role") or "")
            role_lbl = "SEN" if role_raw == "user" else ("ASİSTAN" if role_raw == "assistant" else dash(role_raw).upper())
            preview = dash(row.get("preview"))
            toks = dash(row.get("tokens"))
            weight_val = row.get("weight")
            w_txt = f"{float(weight_val):.2f}" if isinstance(weight_val, (int, float)) else "-"
            is_pinned = bool(row.get("pinned"))
            is_included = bool(row.get("included"))
            is_compressed = bool(row.get("compressed"))
            reason = dash(row.get("reason"))

            pin_badge = " <span class='if-pin-pill'>Sabitli</span>" if is_pinned else ""
            if is_compressed:
                stat_badge = "<span class='if-tag-comp'>Sıkıştırıldı</span>"
            elif is_included:
                stat_badge = "<span class='if-tag-in'>Dahil</span>"
            else:
                stat_badge = "<span class='if-tag-out'>Elendi</span>"

            c1, c2, c3, c4, c5, c6 = st.columns([1.0, 2.7, 1.1, 1.1, 1.5, 1.1], vertical_alignment="center")
            with c1:
                html(f"<div class='if-submeta'><b>T{safe_html(turn_idx)}</b> · {safe_html(role_lbl)}{pin_badge}</div>")
            with c2:
                html(f"<div style='font-size:12.5px;overflow-wrap:anywhere'>{safe_html(preview)}</div>")
            with c3:
                html(f"<div class='if-submeta'><b>{safe_html(toks)}</b> tok · w={safe_html(w_txt)}</div>")
            with c4:
                html(stat_badge)
            with c5:
                html(f"<div class='if-submeta'>{safe_html(reason)}</div>")
            with c6:
                btn_lbl = "Sabiti kaldır" if is_pinned else "Sabitle"
                if mid and st.button(btn_lbl, key=f"p02_pin_{idx}_{mid}", use_container_width=True):
                    _toggle_pin(cid, mid, not is_pinned)

# 6) Context Snapshot & Intent Confidence (latest completed turn)
if not snap:
    st.info("Henüz tamamlanmış bir tur yok.")
else:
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
        if st.button("Bağlam ve eşik ayarlarını düzenle", key="p02_go_settings_bottom"):
            st.switch_page("views/settings.py")
        if pred_data and pred_data.get("features") is not None:
            with st.expander("Niyet özellikleri"):
                st.json(pred_data["features"])

footer()
