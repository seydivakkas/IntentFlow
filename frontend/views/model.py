"""P07 · Yerel model yöneticisi (MODEL REGISTRY)."""
from __future__ import annotations

import streamlit as st
from frontend.common import footer, html, line, page_header, settings, view
from frontend.formatting import backend_mode, format_bytes, model_display_name, safe_html, short_hash

page_header("P07 · MODEL REGISTRY", "Yerel model yöneticisi")
cfg = settings()
ctx = view()
health = ctx.get("health") or {}
runtime = health.get("runtime") or {}
load_metrics = runtime.get("load_metrics") or {}
m_name = model_display_name(cfg, health)
file_size = format_bytes(runtime.get("model_file_bytes"))
file_state = "Diskte mevcut" if runtime.get("model_file_exists") else "Diskte bulunamadı"

html(
    "<div class='if-panel'>"
    "<small>AKTİF MODEL PROFİLİ</small>"
    f"<h2>{safe_html(m_name)}</h2>"
    f"<small>{safe_html(cfg.MODEL_PATH)} · {safe_html(cfg.MODEL_VERSION)} · "
    f"SHA-256 {safe_html(short_hash(cfg.MODEL_CHECKSUM, 16))}</small>"
    "</div>"
)

html(
    "<div class='if-panel active-model'>"
    f"<span class='if-pill if-pill-accent'>GGUF · {safe_html(file_size)}</span>"
    f"<h3>{safe_html(m_name)}</h3>"
    f"<small>{safe_html(file_state)} · v1.0 kapsamındaki aktif yerel model</small>"
    "</div>"
)

with st.container(border=True):
    st.subheader("Model yapılandırması (salt-okunur)")
    line("Backend", backend_mode(cfg))
    line("N_THREADS", cfg.N_THREADS)
    line("N_GPU_LAYERS", "Tümü (-1)" if cfg.N_GPU_LAYERS == -1 else cfg.N_GPU_LAYERS)
    line("N_CTX", cfg.N_CTX)
    if load_metrics:
        if "gpu_offload_supported" in load_metrics:
            line("GPU offload desteği", "Evet" if load_metrics["gpu_offload_supported"] else "Hayır")
        if "cold_start_ms" in load_metrics:
            line("Soğuk başlangıç", f"{load_metrics['cold_start_ms']:.1f} ms")
    st.caption(
        "v1.0 kapsamı tek modeldir; alternatif profil sunulmaz. "
        "Değişiklik için config dosyasını düzenleyip servisleri yeniden başlatın."
    )

footer()
