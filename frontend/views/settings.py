"""P08 · Gelişmiş ayarlar (CONFIGURATION) — canlı etkileşimli backend yapılandırması."""
from __future__ import annotations

import json
import streamlit as st
from backend.client import LocalAPIError
from frontend.common import (
    BUDGET_MODE_LABELS,
    COMPRESSION_LABELS,
    STRATEGY_LABELS,
    active_config,
    api,
    budget_4lane_bar,
    footer,
    html,
    load_context_analysis,
    page_header,
    ranking_bar,
    view,
)
from frontend.formatting import backend_mode, dash

_STRATEGIES = ("sliding_window", "anchor_recent", "semantic_weighted", "hierarchical_tree")
_COMPRESSIONS = ("none", "extractive", "abstractive")
_BUDGET_MODES = ("auto_shift", "manual")


def _compute_draft_budget(
    n_ctx: int,
    mode: str,
    intent: str,
    max_ctx: int,
    max_prompt: int,
    max_resp: int,
) -> dict:
    """Compute live 4-lane budget preview from draft P08 values using backend allocator when available."""
    draft_cfg = {
        "N_CTX": int(n_ctx),
        "MAX_CONTEXT_TOKENS": int(max_ctx),
        "MAX_PROMPT_TOKENS": int(max_prompt),
        "MAX_RESPONSE_TOKENS": int(max_resp),
        "budget_mode": mode,
    }
    try:
        from acpqe.context_intelligence import allocate_budget

        return allocate_budget(int(n_ctx), mode, intent or "", draft_cfg)
    except Exception:
        total = max(int(n_ctx), 1)
        if mode == "manual":
            sys_fid = max(64, int(round(total * 0.10)))
            chat_ctx = max(0, int(max_ctx))
            prompt_exp = max(0, int(max_prompt))
            resp_res = max(0, int(max_resp))
            raw_sum = sys_fid + chat_ctx + prompt_exp + resp_res
            if raw_sum > total and raw_sum > 0:
                scale = total / float(raw_sum)
                sys_fid = int(round(sys_fid * scale))
                chat_ctx = int(round(chat_ctx * scale))
                prompt_exp = int(round(prompt_exp * scale))
                resp_res = max(0, total - (sys_fid + chat_ctx + prompt_exp))
            elif raw_sum < total:
                chat_ctx += total - raw_sum
        else:
            sys_fid = int(round(total * 0.125))
            chat_ctx = int(round(total * 0.525))
            prompt_exp = int(round(total * 0.175))
            resp_res = max(0, total - (sys_fid + chat_ctx + prompt_exp))
        segs = {
            "system_fidelity": sys_fid,
            "chat_context": chat_ctx,
            "prompt_expansion": prompt_exp,
            "response_reserve": resp_res,
        }
        pcts = {k: round((v / total) * 100.0, 1) for k, v in segs.items()}
        return {
            "mode": mode,
            "intent": intent or "",
            "n_ctx": total,
            "segments": segs,
            "percentages": pcts,
        }


page_header("P08 · CONFIGURATION", "Gelişmiş ayarlar")

ctx = view()
if not ctx.get("api_ok"):
    st.error("Yerel API erişilemiyor: " + dash(ctx.get("api_error")))
    footer()
    st.stop()

cfg = active_config()
cfg_hash = cfg.get("config_hash", "")
active_cid = ctx.get("cid")
live_analysis = load_context_analysis(active_cid) if active_cid else None
live_intent = str(((live_analysis or {}).get("budget") or {}).get("intent") or "")

_P08_KEYS = (
    "p08_temp",
    "p08_top_p",
    "p08_seed",
    "p08_backend",
    "p08_threads",
    "p08_n_ctx",
    "p08_max_ctx",
    "p08_max_resp",
    "p08_intent_thr",
    "p08_context_strategy",
    "p08_sliding_window_turns",
    "p08_compression_level",
    "p08_compression_threshold_pct",
    "p08_lock_formulas",
    "p08_lock_code",
    "p08_lock_pinned",
    "p08_budget_mode",
    "p08_max_sugg",
    "p08_max_prompt",
    "p08_sug_style",
    "p08_out_fmt",
    "p08_w_rel",
    "p08_w_aff",
    "p08_w_lrn",
    "p08_w_nov",
    "p08_min_obs",
    "p08_smooth",
)

# Backend config değiştikçe veya çok sayfalı geçişte widget anahtarları temizlendikçe form taslağını senkronize et
if st.session_state.get("p08_synced_hash") != cfg_hash or any(k not in st.session_state for k in _P08_KEYS):
    rw = cfg.get("ranking_weights") or {}
    raw_strat = str(cfg.get("context_strategy", "anchor_recent"))
    raw_comp = str(cfg.get("compression_level", "none"))
    raw_bmode = str(cfg.get("budget_mode", "auto_shift"))
    st.session_state["p08_temp"] = float(cfg.get("TEMPERATURE", 0.0))
    st.session_state["p08_top_p"] = float(cfg.get("TOP_P", 0.95))
    st.session_state["p08_seed"] = int(cfg.get("SEED", 42))
    st.session_state["p08_backend"] = backend_mode(cfg) if backend_mode(cfg) in ("CPU", "CUDA") else "CPU"
    st.session_state["p08_threads"] = int(cfg.get("N_THREADS", 6))
    st.session_state["p08_gpu_layers"] = int(cfg.get("N_GPU_LAYERS", 0))
    st.session_state["p08_n_ctx"] = int(cfg.get("N_CTX", 4096))
    st.session_state["p08_max_ctx"] = int(cfg.get("MAX_CONTEXT_TOKENS", 3072))
    st.session_state["p08_max_resp"] = int(cfg.get("MAX_RESPONSE_TOKENS", 512))
    st.session_state["p08_intent_thr"] = float(cfg.get("intent_threshold", 0.6))
    st.session_state["p08_context_strategy"] = raw_strat if raw_strat in _STRATEGIES else "anchor_recent"
    st.session_state["p08_sliding_window_turns"] = max(1, min(20, int(cfg.get("sliding_window_turns", 4))))
    st.session_state["p08_compression_level"] = raw_comp if raw_comp in _COMPRESSIONS else "none"
    st.session_state["p08_compression_threshold_pct"] = max(30, min(95, int(cfg.get("compression_threshold_pct", 75))))
    st.session_state["p08_lock_formulas"] = bool(cfg.get("lock_formulas", True))
    st.session_state["p08_lock_code"] = bool(cfg.get("lock_code", True))
    st.session_state["p08_lock_pinned"] = bool(cfg.get("lock_pinned", True))
    st.session_state["p08_budget_mode"] = raw_bmode if raw_bmode in _BUDGET_MODES else "auto_shift"
    st.session_state["p08_max_sugg"] = int(cfg.get("MAX_SUGGESTION_TOKENS", 256))
    st.session_state["p08_max_prompt"] = int(cfg.get("MAX_PROMPT_TOKENS", 1024))
    st.session_state["p08_sug_style"] = str(cfg.get("suggestion_style", "Dengeli"))
    st.session_state["p08_out_fmt"] = str(cfg.get("output_format", "Yapılandırılmış açıklama"))
    st.session_state["p08_w_rel"] = int(round(float(rw.get("relevance", 30))))
    st.session_state["p08_w_aff"] = int(round(float(rw.get("intent_affinity", 25))))
    st.session_state["p08_w_lrn"] = int(round(float(rw.get("learned", 35))))
    st.session_state["p08_w_nov"] = int(round(float(rw.get("novelty", 10))))
    st.session_state["p08_min_obs"] = int(cfg.get("min_observations", 3))
    st.session_state["p08_smooth"] = int(cfg.get("smoothing", 4))
    st.session_state["p08_synced_hash"] = cfg_hash


def _sync_scores() -> None:
    st.session_state.show_scores = bool(st.session_state.get("w_show_scores", True))


def _sync_prompt() -> None:
    st.session_state.show_prompt = bool(st.session_state.get("w_show_prompt", True))


tabs = st.tabs(["Inference", "Bağlam & Bütçe", "Öneri ve prompt", "Ranking", "Öğrenme", "Görünüm"])

with tabs[0]:
    with st.container(border=True):
        st.subheader("Üretim parametreleri")
        c1, c2 = st.columns(2)
        with c1:
            st.slider("Temperature", 0.0, 2.0, step=0.05, key="p08_temp")
            st.number_input("Seed", min_value=0, max_value=2147483647, step=1, key="p08_seed")
            st.slider("CPU threads (N_THREADS)", 1, 32, step=1, key="p08_threads")
        with c2:
            st.slider("Top-P", 0.05, 1.0, step=0.05, key="p08_top_p")
            st.selectbox("Çalışma modu", ["CPU", "CUDA"], key="p08_backend")
            if st.session_state["p08_backend"] == "CPU":
                st.caption("CPU modunda GPU layers 0 olarak uygulanır.")
            else:
                st.session_state.setdefault("p08_gpu_layers", int(cfg.get("N_GPU_LAYERS", 0)))
                st.slider("GPU layers (N_GPU_LAYERS)", -1, 64, step=1, key="p08_gpu_layers")

with tabs[1]:
    with st.container(border=True):
        st.subheader("Adaptive Budget Allocation")
        st.radio(
            "Bütçe dağıtım modu",
            options=list(_BUDGET_MODES),
            format_func=lambda k: BUDGET_MODE_LABELS.get(k, k),
            horizontal=True,
            key="p08_budget_mode",
        )
        draft_budget = _compute_draft_budget(
            n_ctx=int(st.session_state["p08_n_ctx"]),
            mode=str(st.session_state["p08_budget_mode"]),
            intent=live_intent,
            max_ctx=int(st.session_state["p08_max_ctx"]),
            max_prompt=int(st.session_state["p08_max_prompt"]),
            max_resp=int(st.session_state["p08_max_resp"]),
        )
        budget_4lane_bar(draft_budget)
        if int(st.session_state["p08_max_ctx"]) + int(st.session_state["p08_max_resp"]) > int(st.session_state["p08_n_ctx"]):
            html(
                "<div class='if-alert-danger'>Uyarı: Maksimum girdi bağlamı + Maksimum yanıt token'ı, "
                "N_CTX sınırını aşıyor; backend kaydı reddedecektir.</div>"
            )
        c1, c2 = st.columns(2)
        with c1:
            st.slider("Runtime context (N_CTX)", 512, 16384, step=256, key="p08_n_ctx")
            st.slider("Maksimum yanıt token'ı", 128, 4096, step=64, key="p08_max_resp")
        with c2:
            st.slider("Maksimum girdi bağlamı", 256, 8192, step=128, key="p08_max_ctx")
            st.slider("Niyet güven eşiği", 0.0, 1.0, step=0.05, key="p08_intent_thr")

    with st.container(border=True):
        st.subheader("Bağlam Topolojisi")
        tc1, tc2 = st.columns([2, 1.3], vertical_alignment="bottom")
        with tc1:
            st.selectbox(
                "Bağlam stratejisi",
                options=list(_STRATEGIES),
                format_func=lambda k: STRATEGY_LABELS.get(k, k),
                key="p08_context_strategy",
            )
        with tc2:
            st.slider("Sliding Window tur sayısı", 1, 20, step=1, key="p08_sliding_window_turns")

    with st.container(border=True):
        st.subheader("Adaptive Context Compression")
        ac1, ac2 = st.columns([2, 1.3], vertical_alignment="bottom")
        with ac1:
            st.selectbox(
                "Sıkıştırma düzeyi",
                options=list(_COMPRESSIONS),
                format_func=lambda k: COMPRESSION_LABELS.get(k, k),
                key="p08_compression_level",
            )
        with ac2:
            st.slider("Otomatik sıkıştırma doluluk eşiği (%)", 30, 95, step=5, key="p08_compression_threshold_pct")
        st.caption("Kayıpsız Koruma Kilitleri")
        lk1, lk2, lk3 = st.columns(3)
        with lk1:
            st.checkbox("Formüller (LaTeX, O(...))", key="p08_lock_formulas")
        with lk2:
            st.checkbox("Kod blokları", key="p08_lock_code")
        with lk3:
            st.checkbox("Sabitlenen mesajlar", key="p08_lock_pinned")

with tabs[2]:
    with st.container(border=True):
        st.subheader("Next Query Generation & Prompt Expansion")
        st.caption(f"Takip önerisi sayısı: {dash(cfg.get('NUM_SUGGESTIONS'))} (sabit) · Şablon: {dash(cfg.get('PROMPT_TEMPLATE_VERSION'))}")
        c1, c2 = st.columns(2)
        with c1:
            st.selectbox(
                "Öneri stratejisi (M03 / M04)",
                ["Dengeli", "Akademik", "Uygulamalı"],
                key="p08_sug_style",
            )
            st.slider("Öneri çıktı bütçesi (MAX_SUGGESTION_TOKENS)", 64, 1024, step=32, key="p08_max_sugg")
        with c2:
            st.selectbox(
                "Varsayılan çıktı biçimi (M05)",
                [
                    "Yapılandırılmış açıklama",
                    "Adım adım çözüm",
                    "Karşılaştırmalı tablo",
                    "Kısa özet",
                    "Ayrıntılı teknik açıklama",
                ],
                key="p08_out_fmt",
            )
            st.slider("Prompt bütçesi (MAX_PROMPT_TOKENS)", 128, 4096, step=64, key="p08_max_prompt")

with tabs[3]:
    with st.container(border=True):
        st.subheader("Adaptive Ranking")
        draft_weights = {
            "relevance": float(st.session_state["p08_w_rel"]),
            "intent_affinity": float(st.session_state["p08_w_aff"]),
            "learned": float(st.session_state["p08_w_lrn"]),
            "novelty": float(st.session_state["p08_w_nov"]),
        }
        if sum(draft_weights.values()) > 0:
            ranking_bar(draft_weights)
        else:
            st.error("En az bir ranking ağırlığı 0'dan büyük olmalıdır.")
        c1, c2 = st.columns(2)
        with c1:
            st.slider("Bağlam uygunluğu", 0, 100, step=1, key="p08_w_rel")
            st.slider("Geçmiş davranış (öğrenme)", 0, 100, step=1, key="p08_w_lrn")
        with c2:
            st.slider("Niyet uygunluğu", 0, 100, step=1, key="p08_w_aff")
            st.slider("Yenilik", 0, 100, step=1, key="p08_w_nov")

with tabs[4]:
    with st.container(border=True):
        st.subheader("Behavioral Learning")
        c1, c2 = st.columns(2)
        with c1:
            st.slider("Minimum gözlem (min_observations)", 1, 20, step=1, key="p08_min_obs")
        with c2:
            st.slider("Öncül gücü (smoothing)", 1, 20, step=1, key="p08_smooth")
        if st.button("Davranışsal bellek sayfasına git"):
            st.switch_page("views/memory.py")

with tabs[5]:
    with st.container(border=True):
        st.subheader("Görünüm ve tema (anında uygulanır)")
        st.checkbox(
            "Sohbette öneri skorlarını göster",
            value=bool(st.session_state.show_scores),
            key="w_show_scores",
            on_change=_sync_scores,
        )
        st.checkbox(
            "Son genişletilmiş prompt panelini göster",
            value=bool(st.session_state.show_prompt),
            key="w_show_prompt",
            on_change=_sync_prompt,
        )
        v_map = {"Geniş": "wide", "Kompakt": "compact", "Gizle": "hidden"}
        rev_v = {v: k for k, v in v_map.items()}
        cur_v = rev_v.get(st.session_state.get("sug_view", "wide"), "Geniş")
        picked_v = st.segmented_control(
            "Varsayılan öneri görünümü",
            ["Geniş", "Kompakt", "Gizle"],
            default=cur_v,
            key=f"p08_sug_view_{cur_v}",
        )
        if picked_v in v_map and v_map[picked_v] != st.session_state.get("sug_view"):
            st.session_state.sug_view = v_map[picked_v]
            st.toast(f"Öneri görünümü '{picked_v}' olarak güncellendi.")
            st.rerun()
        st.caption("Tema seçimi sayfa üst başlığındaki Gündüz / Gece / Sistem düğmelerindedir.")

effective_gpu = 0 if st.session_state["p08_backend"] == "CPU" else int(st.session_state.get("p08_gpu_layers", cfg.get("N_GPU_LAYERS", 0)))
patch_payload = {
    "TEMPERATURE": float(st.session_state["p08_temp"]),
    "TOP_P": float(st.session_state["p08_top_p"]),
    "SEED": int(st.session_state["p08_seed"]),
    "N_THREADS": int(st.session_state["p08_threads"]),
    "N_GPU_LAYERS": effective_gpu,
    "N_CTX": int(st.session_state["p08_n_ctx"]),
    "MAX_CONTEXT_TOKENS": int(st.session_state["p08_max_ctx"]),
    "MAX_RESPONSE_TOKENS": int(st.session_state["p08_max_resp"]),
    "MAX_SUGGESTION_TOKENS": int(st.session_state["p08_max_sugg"]),
    "MAX_PROMPT_TOKENS": int(st.session_state["p08_max_prompt"]),
    "suggestion_style": str(st.session_state["p08_sug_style"]),
    "output_format": str(st.session_state["p08_out_fmt"]),
    "intent_threshold": float(st.session_state["p08_intent_thr"]),
    "context_strategy": str(st.session_state["p08_context_strategy"]),
    "sliding_window_turns": int(st.session_state["p08_sliding_window_turns"]),
    "compression_level": str(st.session_state["p08_compression_level"]),
    "compression_threshold_pct": int(st.session_state["p08_compression_threshold_pct"]),
    "lock_formulas": bool(st.session_state["p08_lock_formulas"]),
    "lock_code": bool(st.session_state["p08_lock_code"]),
    "lock_pinned": bool(st.session_state["p08_lock_pinned"]),
    "budget_mode": str(st.session_state["p08_budget_mode"]),
    "min_observations": int(st.session_state["p08_min_obs"]),
    "smoothing": int(st.session_state["p08_smooth"]),
    "ranking_weights": {
        "relevance": float(st.session_state["p08_w_rel"]),
        "intent_affinity": float(st.session_state["p08_w_aff"]),
        "learned": float(st.session_state["p08_w_lrn"]),
        "novelty": float(st.session_state["p08_w_nov"]),
    },
}

cur_rw = cfg.get("ranking_weights") or {}
current_comparable = {
    "TEMPERATURE": float(cfg.get("TEMPERATURE", 0.0)),
    "TOP_P": float(cfg.get("TOP_P", 0.95)),
    "SEED": int(cfg.get("SEED", 42)),
    "N_THREADS": int(cfg.get("N_THREADS", 6)),
    "N_GPU_LAYERS": int(cfg.get("N_GPU_LAYERS", 0)),
    "N_CTX": int(cfg.get("N_CTX", 4096)),
    "MAX_CONTEXT_TOKENS": int(cfg.get("MAX_CONTEXT_TOKENS", 3072)),
    "MAX_RESPONSE_TOKENS": int(cfg.get("MAX_RESPONSE_TOKENS", 512)),
    "MAX_SUGGESTION_TOKENS": int(cfg.get("MAX_SUGGESTION_TOKENS", 256)),
    "MAX_PROMPT_TOKENS": int(cfg.get("MAX_PROMPT_TOKENS", 1024)),
    "suggestion_style": str(cfg.get("suggestion_style", "Dengeli")),
    "output_format": str(cfg.get("output_format", "Yapılandırılmış açıklama")),
    "intent_threshold": float(cfg.get("intent_threshold", 0.6)),
    "context_strategy": str(cfg.get("context_strategy", "anchor_recent")),
    "sliding_window_turns": int(cfg.get("sliding_window_turns", 4)),
    "compression_level": str(cfg.get("compression_level", "none")),
    "compression_threshold_pct": int(cfg.get("compression_threshold_pct", 75)),
    "lock_formulas": bool(cfg.get("lock_formulas", True)),
    "lock_code": bool(cfg.get("lock_code", True)),
    "lock_pinned": bool(cfg.get("lock_pinned", True)),
    "budget_mode": str(cfg.get("budget_mode", "auto_shift")),
    "min_observations": int(cfg.get("min_observations", 3)),
    "smoothing": int(cfg.get("smoothing", 4)),
    "ranking_weights": {
        "relevance": float(cur_rw.get("relevance", 30)),
        "intent_affinity": float(cur_rw.get("intent_affinity", 25)),
        "learned": float(cur_rw.get("learned", 35)),
        "novelty": float(cur_rw.get("novelty", 10)),
    },
}
is_dirty = patch_payload != current_comparable

if is_dirty:
    html("<div class='if-dirty'>Kaydedilmemiş yapılandırma değişiklikleri var.</div>")

b1, b2, b3, b4 = st.columns([1.6, 1, 1.2, 1.4])
with b1:
    if st.button("Kaydet ve uygula", type="primary", disabled=not is_dirty, use_container_width=True):
        try:
            res = api().call("PUT", "/v1/config", patch_payload)
            st.session_state["p08_synced_hash"] = ""
            if res.get("reload_error"):
                st.session_state.toast_msg = f"Ayarlar kaydedildi (model uyarısı: {res['reload_error']})."
            else:
                st.session_state.toast_msg = "Ayarlar kaydedildi ve backend'e uygulandı."
            st.rerun()
        except LocalAPIError as exc:
            st.error("Ayarlar reddedildi: " + str(exc))
with b2:
    if st.button("Vazgeç", disabled=not is_dirty, use_container_width=True):
        st.session_state["p08_synced_hash"] = ""
        st.rerun()
with b3:
    if st.button("Varsayılana dön", use_container_width=True):
        defs = cfg.get("defaults") or {}
        if defs:
            try:
                api().call(
                    "PUT",
                    "/v1/config",
                    {
                        "MODEL_PATH": defs["MODEL_PATH"],
                        "TEMPERATURE": float(defs["TEMPERATURE"]),
                        "TOP_P": float(defs["TOP_P"]),
                        "SEED": int(defs["SEED"]),
                        "N_THREADS": int(defs["N_THREADS"]),
                        "N_GPU_LAYERS": int(defs["N_GPU_LAYERS"]),
                        "N_CTX": int(defs["N_CTX"]),
                        "MAX_CONTEXT_TOKENS": int(defs["MAX_CONTEXT_TOKENS"]),
                        "MAX_RESPONSE_TOKENS": int(defs["MAX_RESPONSE_TOKENS"]),
                        "MAX_SUGGESTION_TOKENS": int(defs["MAX_SUGGESTION_TOKENS"]),
                        "MAX_PROMPT_TOKENS": int(defs["MAX_PROMPT_TOKENS"]),
                        "suggestion_style": str(defs.get("suggestion_style", "Dengeli")),
                        "output_format": str(defs.get("output_format", "Yapılandırılmış açıklama")),
                        "intent_threshold": float(defs["intent_threshold"]),
                        "context_strategy": str(defs.get("context_strategy", "anchor_recent")),
                        "sliding_window_turns": int(defs.get("sliding_window_turns", 4)),
                        "compression_level": str(defs.get("compression_level", "none")),
                        "compression_threshold_pct": int(defs.get("compression_threshold_pct", 75)),
                        "lock_formulas": bool(defs.get("lock_formulas", True)),
                        "lock_code": bool(defs.get("lock_code", True)),
                        "lock_pinned": bool(defs.get("lock_pinned", True)),
                        "budget_mode": str(defs.get("budget_mode", "auto_shift")),
                        "min_observations": int(defs["min_observations"]),
                        "smoothing": int(defs["smoothing"]),
                        "ranking_weights": defs["ranking_weights"],
                    },
                )
                st.session_state["p08_synced_hash"] = ""
                st.session_state.toast_msg = "Varsayılan yapılandırmaya dönüldü."
                st.rerun()
            except LocalAPIError as exc:
                st.error(str(exc))
with b4:
    export_cfg = {k: v for k, v in cfg.items() if k != "defaults"}
    st.download_button(
        "Aktif ayarları JSON indir",
        json.dumps(export_cfg, ensure_ascii=False, indent=2),
        file_name="intentflow-config.json",
        mime="application/json",
        use_container_width=True,
    )

with st.container(border=True):
    st.subheader("Aktif yapılandırma (canlı backend)")
    st.json({k: v for k, v in cfg.items() if k != "defaults"})

footer()
