"""P07 · Yerel model yöneticisi (MODEL REGISTRY) — canlı Ollama (127.0.0.1:11434) ve yerel GGUF seçimi."""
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
provider = str(cfg.get("MODEL_PROVIDER", "gguf"))
m_name = model_display_name(cfg, health)
file_size = format_bytes(runtime.get("model_file_bytes"))
active_path = dash(runtime.get("active_model_path") or cfg.get("MODEL_PATH"))
loaded_state = "Yüklü ve hazır" if cfg.get("model_loaded") else f"Yüklü değil ({dash(cfg.get('model_error'))})"

html(
    "<div class='if-panel active-model'>"
    f"<div class='if-line' style='padding:0 0 6px 0;border:0'><small>AKTİF MODEL PROFİLİ</small>"
    f"<span class='if-pill if-pill-accent'>{safe_html(provider.upper())} · {safe_html(file_size)}</span></div>"
    f"<h2>{safe_html(m_name)}</h2>"
    f"<small>{safe_html(active_path)} · {safe_html(loaded_state)}</small>"
    "</div>"
)

h_left, h_right = st.columns([3, 1], vertical_alignment="center")
with h_left:
    st.subheader("Yerel Ollama modelleri (127.0.0.1:11434)")
with h_right:
    if st.button("Modelleri yenile", use_container_width=True):
        st.rerun()

try:
    registry = api().call("GET", "/v1/models")
except LocalAPIError as exc:
    st.error(str(exc))
    registry = {"ollama_available": False, "ollama": [], "gguf": []}

ollama_models = registry.get("ollama") or []
gguf_models = registry.get("gguf") or []

if not registry.get("ollama_available"):
    with st.container(border=True):
        st.info("Yerel Ollama servisi (`127.0.0.1:11434`) şu an erişilemiyor. Ollama açıksa 'Modelleri yenile'ye basın.")
elif not ollama_models:
    with st.container(border=True):
        st.info("Yerel Ollama'da indirilmiş model bulunamadı.")
else:
    cols = st.columns(2)
    for idx, item in enumerate(ollama_models):
        with cols[idx % 2]:
            is_active = bool(item.get("active"))
            active_cls = "active-model" if is_active else ""
            meta_parts = [p for p in (item.get("parameter_size"), item.get("quantization_level"), format_bytes(item.get("size_bytes"))) if p and p != "-"]
            pill_txt = " · ".join(meta_parts) if meta_parts else "OLLAMA"
            html(
                f"<div class='if-panel {active_cls}'>"
                f"<span class='if-pill if-pill-accent'>{safe_html(pill_txt)}</span>"
                f"<h3>{safe_html(item.get('name'))}</h3>"
                f"<small>Aile: {safe_html(dash(item.get('family')))} · Güncelleme: {safe_html(dash(item.get('modified_at')))}</small>"
                "</div>"
            )
            btn_txt = "Aktif model" if is_active else "Bu modeli seç ve yükle"
            if st.button(
                btn_txt,
                key=f"pick_ollama_{idx}",
                type="primary" if is_active else "secondary",
                disabled=is_active,
                use_container_width=True,
            ):
                try:
                    res = api().call(
                        "PUT",
                        "/v1/config",
                        {"MODEL_PROVIDER": "ollama", "OLLAMA_MODEL": item["name"]},
                    )
                    if res.get("model_reloaded"):
                        st.session_state.toast_msg = f"Aktif model değiştirildi: {item['name']}"
                    else:
                        st.session_state.toast_msg = f"Model bağlanamadı: {dash(res.get('reload_error'))}"
                    st.rerun()
                except LocalAPIError as exc:
                    st.error(str(exc))

st.subheader("Diskteki yerel GGUF modelleri (`models/`)")
if not gguf_models:
    with st.container(border=True):
        st.caption(
            "`models/` klasöründe yerel `.gguf` dosyası yok. Doğrudan `llama-cpp-python` ile GGUF kullanmak "
            "isterseniz model dosyanızı `models/` klasörüne ekleyip yenileyin veya aşağıdan yol belirtin."
        )
else:
    cols = st.columns(2)
    for idx, item in enumerate(gguf_models):
        with cols[idx % 2]:
            is_active = bool(item.get("active"))
            active_cls = "active-model" if is_active else ""
            html(
                f"<div class='if-panel {active_cls}'>"
                f"<span class='if-pill if-pill-accent'>GGUF · {safe_html(format_bytes(item.get('size_bytes')))}</span>"
                f"<h3>{safe_html(item.get('name'))}</h3>"
                f"<small>{safe_html(item.get('path'))} · {safe_html(dash(item.get('modified_at')))}</small>"
                "</div>"
            )
            btn_txt = "Aktif GGUF" if is_active else "Bu GGUF modelini kullan"
            if st.button(
                btn_txt,
                key=f"pick_gguf_{idx}",
                type="primary" if is_active else "secondary",
                disabled=is_active,
                use_container_width=True,
            ):
                try:
                    res = api().call(
                        "PUT",
                        "/v1/config",
                        {"MODEL_PROVIDER": "gguf", "MODEL_PATH": item["path"]},
                    )
                    if res.get("model_reloaded"):
                        st.session_state.toast_msg = f"GGUF yüklendi: {item['name']}"
                    else:
                        st.session_state.toast_msg = f"GGUF yüklenemedi: {dash(res.get('reload_error'))}"
                    st.rerun()
                except LocalAPIError as exc:
                    st.error(str(exc))

with st.container(border=True):
    st.subheader("Çalışma zamanı ve özel GGUF yapılandırması")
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
        st.caption("CPU modunda GPU katman sayısı 0 olarak uygulanır.")
    else:
        gpu_default = cur_gpu if cur_gpu != 0 else -1
        gpu_layers = st.slider(
            "GPU katmanları (N_GPU_LAYERS · -1: tüm katmanlar)",
            -1,
            64,
            max(-1, min(64, gpu_default)),
        )

    b1, b2 = st.columns(2)
    with b1:
        if st.button("Backend / thread ayarını uygula", type="primary", use_container_width=True):
            try:
                api().call(
                    "PUT",
                    "/v1/config",
                    {"N_THREADS": int(threads), "N_GPU_LAYERS": int(gpu_layers)},
                )
                st.session_state.toast_msg = "Çalışma zamanı ayarları uygulandı."
                st.rerun()
            except LocalAPIError as exc:
                st.error("Yapılandırma reddedildi: " + str(exc))
    with b2:
        if st.button("Özel GGUF yolunu yükle", use_container_width=True):
            try:
                res = api().call(
                    "PUT",
                    "/v1/config",
                    {
                        "MODEL_PROVIDER": "gguf",
                        "MODEL_PATH": model_path.strip(),
                        "N_THREADS": int(threads),
                        "N_GPU_LAYERS": int(gpu_layers),
                    },
                )
                if res.get("model_reloaded"):
                    st.session_state.toast_msg = "GGUF modeli yüklendi."
                else:
                    st.session_state.toast_msg = f"Ayar kaydedildi; GGUF yüklenemedi: {dash(res.get('reload_error'))}"
                st.rerun()
            except LocalAPIError as exc:
                st.error("Yapılandırma reddedildi: " + str(exc))

if load_metrics:
    with st.container(border=True):
        st.subheader("Yüklü model ayrıntıları")
        line("Sağlayıcı", load_metrics.get("provider", provider))
        line("Mimari", load_metrics.get("model_architecture"))
        line("Parametre", load_metrics.get("parameter_size"))
        line("Quantization", load_metrics.get("quantization_level"))
        cold = load_metrics.get("cold_start_ms")
        line("Soğuk başlangıç", f"{cold:.1f} ms" if cold is not None else "-")

footer()
