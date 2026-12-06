"""P07 · Yerel model yöneticisi (MODEL REGISTRY)."""
from __future__ import annotations

import streamlit as st
from frontend.common import footer, html, line, page_header, settings
from frontend.formatting import backend_mode, safe_html, short_hash

page_header("P07 · MODEL REGISTRY", "Yerel model yöneticisi")
cfg = settings()

html(
    "<div class='if-panel'>"
    "<small>AKTİF MODEL PROFİLİ</small>"
    "<h2>Qwen3.5-2B</h2>"
    f"<small>{safe_html(cfg.MODEL_PATH)} · {safe_html(cfg.MODEL_VERSION)} · "
    f"SHA-256 {safe_html(short_hash(cfg.MODEL_CHECKSUM, 16))}</small>"
    "</div>"
)

html(
    "<div class='if-panel active-model'>"
    "<span class='if-pill'>2B · GGUF</span>"
    "<h3>Qwen3.5-2B</h3>"
    "<small>Seçili profil · v1.0 kapsamındaki tek yerel model</small>"
    "</div>"
)

with st.container(border=True):
    st.subheader("Model yapılandırması (salt-okunur)")
    line("Backend", backend_mode(cfg))
    line("N_THREADS", cfg.N_THREADS)
    line("N_GPU_LAYERS", "Tümü (-1)" if cfg.N_GPU_LAYERS == -1 else cfg.N_GPU_LAYERS)
    line("N_CTX", cfg.N_CTX)
    st.caption(
        "v1.0 kapsamı tek modeldir; alternatif profil sunulmaz. "
        "Değişiklik için config dosyasını düzenleyip servisleri yeniden başlatın."
    )

footer()
