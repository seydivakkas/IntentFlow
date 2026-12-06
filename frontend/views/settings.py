"""P08 · Gelişmiş ayarlar (CONFIGURATION)."""
from __future__ import annotations

from dataclasses import asdict
import json
import streamlit as st
from frontend.common import footer, line, page_header, ranking_bar, settings, stacked_bar, view
from frontend.formatting import backend_mode

page_header("P08 · CONFIGURATION", "Gelişmiş ayarlar")
cfg = settings()
runtime = ((view().get("health") or {}).get("runtime")) or {}


def _sync_scores() -> None:
    st.session_state.show_scores = bool(st.session_state.get("w_show_scores", True))


def _sync_prompt() -> None:
    st.session_state.show_prompt = bool(st.session_state.get("w_show_prompt", True))


tabs = st.tabs(["Inference", "Bağlam", "Öneri ve prompt", "Ranking", "Öğrenme", "Görünüm"])

with tabs[0]:
    with st.container(border=True):
        st.subheader("Üretim parametreleri")
        line("TEMPERATURE", cfg.TEMPERATURE)
        line("TOP_P", cfg.TOP_P)
        line("SEED", cfg.SEED)
        line("Çalışma modu", backend_mode(cfg))
        line("N_THREADS", cfg.N_THREADS)
        line("N_GPU_LAYERS", "Tümü (-1)" if cfg.N_GPU_LAYERS == -1 else cfg.N_GPU_LAYERS)

with tabs[1]:
    with st.container(border=True):
        st.subheader("Context Intelligence")
        stacked_bar(cfg.MAX_CONTEXT_TOKENS, cfg.MAX_RESPONSE_TOKENS, cfg.N_CTX, "Bağlam", "Yanıt")
        line("N_CTX", cfg.N_CTX)
        line("MAX_CONTEXT_TOKENS", cfg.MAX_CONTEXT_TOKENS)
        line("MAX_RESPONSE_TOKENS", cfg.MAX_RESPONSE_TOKENS)
        line("MAX_INPUT_CHARS", cfg.MAX_INPUT_CHARS)

with tabs[2]:
    with st.container(border=True):
        st.subheader("Next Query Generation & Prompt Expansion")
        line("NUM_SUGGESTIONS", f"{cfg.NUM_SUGGESTIONS} (sabit)")
        line("MAX_SUGGESTION_TOKENS", cfg.MAX_SUGGESTION_TOKENS)
        line("MAX_PROMPT_TOKENS", cfg.MAX_PROMPT_TOKENS)
        line("PROMPT_TEMPLATE_VERSION", cfg.PROMPT_TEMPLATE_VERSION)

with tabs[3]:
    with st.container(border=True):
        st.subheader("Adaptive Ranking")
        ranking_bar(runtime.get("ranking_weights"))
        st.write(
            f"Sıralama backend'de `{runtime.get('ranking_version', 'rank.v1')}` deterministik formülüyle çalışır; "
            "ağırlıklar yapılandırma veya arayüz üzerinden değiştirilemez."
        )

with tabs[4]:
    with st.container(border=True):
        st.subheader("Behavioral Learning")
        st.write(
            "Davranışsal öğrenme konuşma bazlıdır, yalnızca açık izinle etkinleşir ve "
            "sıfırlandığında yeni bir dönem (epoch) başlatır; model ağırlıkları değişmez."
        )
        if st.button("Davranışsal bellek sayfasına git"):
            st.switch_page("views/memory.py")

with tabs[5]:
    with st.container(border=True):
        st.subheader("Görünüm ve tema")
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
        st.caption("Tema başlıktaki düğmelerdedir; tercihler yalnız bu oturumda kalır.")

with st.container(border=True):
    st.subheader("Aktif yapılandırma")
    payload = {**asdict(cfg), "config_hash": cfg.config_hash}
    st.json(payload)
    st.download_button(
        "Aktif ayarları JSON indir",
        json.dumps(payload, ensure_ascii=False, indent=2),
        file_name="intentflow-config.json",
        mime="application/json",
    )

footer()
