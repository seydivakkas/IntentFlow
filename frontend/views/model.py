"""P07 · Yerel model yöneticisi (MODEL REGISTRY) — gerçek yerel GGUF tarama ve seçimi."""
from __future__ import annotations

import streamlit as st
from backend.client import LocalAPIError
from frontend.common import active_config, api, footer, html, line, page_header, view
from frontend.formatting import backend_mode, dash, format_bytes, model_display_name, safe_html, short_hash

page_header("P07 · MODEL REGISTRY", "Yerel model yöneticisi")

ctx = view()
if not ctx.get("api_ok"):
    st.error("Yerel API erişilemiyor: " + dash(ctx.get("api_error")))
    footer()
    st.stop()

cfg = active_config()
health = ctx.get("health") or {}
runtime = health.get("runtime") or {}
load_metrics = runtime.get("load_metrics") or {}
m_name = model_display_name(cfg, health)
file_size = format_bytes(runtime.get("model_file_bytes"))
loaded_state = "Yüklü ve hazır" if cfg.get("model_loaded") else f"Yüklü değil ({dash(cfg.get('model_error'))})"

html(
    "<div class='if-panel active-model'>"
    "<small>AKTİF MODEL PROFİLİ</small>"
    f"<h2>{safe_html(m_name)}</h2>"
    f"<small>{safe_html(dash(cfg.get('MODEL_PATH')))} · {safe_html(file_size)} · "
    f"SHA-256 {safe_html(short_hash(cfg.get('MODEL_CHECKSUM'), 16))} · {safe_html(loaded_state)}</small>"
    "</div>"
)

# Diskteki models/ klasörünü gerçek zamanlı tara
h_left, h_right = st.columns([3, 1], vertical_alignment="center")
with h_left:
    st.subheader("Diskteki yerel GGUF modelleri (`models/`)")
with h_right:
    if st.button("Klasörü yenile", use_container_width=True):
        st.rerun()

try:
    local_models = api().call("GET", "/v1/models")
except LocalAPIError as exc:
    st.error(str(exc))
    local_models = []

if not local_models:
    with st.container(border=True):
        st.info(
            "`models/` klasöründe yerel `.gguf` dosyası bulunamadı. "
            "Model dosyanızı `models/` klasörüne ekleyip 'Klasörü yenile'ye basın "
            "veya aşağıdan göreli model yolunu yazın."
        )
else:
    cols = st.columns(2)
    for idx, item in enumerate(local_models):
        with cols[idx % 2]:
            active_cls = "active-model" if item.get("active") else ""
            html(
                f"<div class='if-panel {active_cls}'>"
                f"<span class='if-pill if-pill-accent'>GGUF · {safe_html(format_bytes(item.get('size_bytes')))}</span>"
                f"<h3>{safe_html(item.get('name'))}</h3>"
                f"<small>{safe_html(item.get('path'))} · {safe_html(dash(item.get('modified_at')))}</small>"
                "</div>"
            )
            btn_txt = "Aktif model" if item.get("active") else "Bu modeli seç"
            if st.button(
                btn_txt,
                key=f"pick_model_{idx}",
                type="primary" if item.get("active") else "secondary",
                use_container_width=True,
            ):
                st.session_state["p07_model_path"] = item["path"]
                st.session_state.toast_msg = f"Taslağa seçildi: {item['name']}"
                st.rerun()

with st.container(border=True):
    st.subheader("Model ve çalışma zamanı yapılandırması")
    default_path = st.session_state.get("p07_model_path") or cfg.get("MODEL_PATH", "")
    model_path = st.text_input("Yerel GGUF dosya yolu (`models/.../*.gguf`)", value=default_path)

    cur_backend = backend_mode(cfg)
    backend_idx = 1 if cur_backend == "CUDA" else 0
    c1, c2 = st.columns(2)
    with c1:
        selected_backend = st.selectbox("Inference backend", ["CPU", "CUDA"], index=backend_idx)
    with c2:
        threads = st.slider("CPU iş parçacığı (N_THREADS)", 1, 32, int(cfg.get("N_THREADS", 6)))

    cur_gpu = int(cfg.get("N_GPU_LAYERS", 0))
    if selected_backend == "CPU":
        gpu_layers = 0
        st.caption("CPU modunda GPU katman sayısı otomatik olarak 0 uygulanır.")
    else:
        gpu_default = cur_gpu if cur_gpu != 0 else -1
        gpu_layers = st.slider(
            "GPU katmanları (N_GPU_LAYERS · -1: tüm katmanlar)",
            -1,
            64,
            max(-1, min(64, gpu_default)),
        )

    if st.button("Model profilini uygula ve yükle", type="primary"):
        try:
            res = api().call(
                "PUT",
                "/v1/config",
                {
                    "MODEL_PATH": model_path.strip(),
                    "N_THREADS": int(threads),
                    "N_GPU_LAYERS": int(gpu_layers),
                },
            )
            st.session_state.pop("p07_model_path", None)
            if res.get("model_reloaded"):
                st.session_state.toast_msg = "Model profili uygulandı ve yerel model yüklendi."
            elif res.get("reload_error"):
                st.session_state.toast_msg = f"Ayar kaydedildi; model yüklenemedi: {res['reload_error']}"
            else:
                st.session_state.toast_msg = "Model yapılandırması kaydedildi."
            st.rerun()
        except LocalAPIError as exc:
            st.error("Yapılandırma reddedildi: " + str(exc))

if load_metrics:
    with st.container(border=True):
        st.subheader("Yüklü model metrikleri")
        line("Mimari", load_metrics.get("model_architecture"))
        line(
            "GPU offload desteği",
            "Evet" if load_metrics.get("gpu_offload_supported") else ("Hayır" if "gpu_offload_supported" in load_metrics else "-"),
        )
        cold = load_metrics.get("cold_start_ms")
        line("Soğuk başlangıç", f"{cold:.1f} ms" if cold is not None else "-")

footer()
