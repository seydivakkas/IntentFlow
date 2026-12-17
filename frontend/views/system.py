"""P06 · Sistem ve performans (RUNTIME)."""
from __future__ import annotations

import streamlit as st
from frontend.common import active_config, footer, line, page_header, stacked_bar, tiles, view
from frontend.formatting import backend_mode, dash, format_bytes, mib, model_display_name, short_hash

page_header("P06 · RUNTIME", "Sistem ve performans")

ctx = view()
api_ok = bool(ctx.get("api_ok"))
cfg = active_config()
health = ctx.get("health") or {}
runtime = health.get("runtime") or {}
load_metrics = runtime.get("load_metrics") or {}

ngl = cfg.get("N_GPU_LAYERS")
gpu_label = "-" if ngl is None else ("Tümü (-1)" if ngl == -1 else str(ngl))
tiles([
    ("Backend", backend_mode(cfg) if api_ok else "-", "Aktif yapılandırma"),
    ("Context", cfg.get("N_CTX") if api_ok else "-", "Kapasite"),
    ("GPU katmanı", gpu_label if api_ok else "-", "Aktif yapılandırma"),
])

with st.container(border=True):
    st.subheader("Servis Durumu")
    m_name = model_display_name(cfg, health) if api_ok else "-"
    model_short = short_hash(health.get("model"), 20)
    if api_ok:
        prov = str(runtime.get("provider", "gguf")).upper()
        if runtime.get("model_loaded"):
            llm_status = f"{m_name} ({prov}) · Yüklü ({format_bytes(runtime.get('model_file_bytes'))})"
        else:
            file_note = (
                f"dosya mevcut ({format_bytes(runtime.get('model_file_bytes'))})"
                if runtime.get("model_file_exists")
                else "dosya diskte yok"
            )
            llm_status = f"{m_name} ({prov}) · Yüklü değil ({dash(runtime.get('model_error'))}) · {file_note}"
        sql_status = f"{runtime.get('conversation_count', 0)} konuşma · {runtime.get('turn_count', 0)} tur"
        net_status = f"{runtime.get('blocked_network_attempts', 0)} engellenen dış ağ girişimi"
    else:
        llm_status = "-"
        sql_status = "-"
        net_status = "-"
    line("Yerel LLM", llm_status)
    line("FastAPI", "Hazır" if api_ok else "Erişilemiyor")
    line("SQLite", sql_status)
    line("Streamlit", "Çalışıyor")
    line("Python ağ koruması", net_status)

p95 = runtime.get("p95_latency_ms")
tps = runtime.get("avg_tokens_per_second")
cold = load_metrics.get("cold_start_ms")
runs = runtime.get("run_count") if api_ok else None

tiles([
    ("P95 gecikme", f"{p95:.1f} ms" if p95 is not None else "-", "Gerçek model_runs" if p95 is not None else "Ölçüm yok"),
    ("Peak VRAM", mib(runtime.get("peak_vram_bytes")), "Örneklenmiş" if runtime.get("peak_vram_bytes") is not None else "Ölçüm yok"),
    ("Ort. Token/sn", f"{tps:.2f}" if tps is not None else "-", "Uçtan uca" if tps is not None else "Ölçüm yok"),
    ("Peak RAM", mib(runtime.get("peak_rss_bytes")), "Örneklenmiş" if runtime.get("peak_rss_bytes") is not None else "Ölçüm yok"),
    ("Model çalıştırma", runs if runs is not None else "-", "Toplam kayıtlı çağrı"),
    ("Soğuk başlangıç", f"{cold:.1f} ms" if cold is not None else "-", "Model yükleme" if cold is not None else "Ölçüm yok"),
])

with st.container(border=True):
    st.subheader("Kaynak Bütçesi")
    if api_ok and cfg.get("N_CTX"):
        stacked_bar(
            int(cfg["MAX_CONTEXT_TOKENS"]),
            int(cfg["MAX_RESPONSE_TOKENS"]),
            int(cfg["N_CTX"]),
            "Girdi bağlamı",
            "Maks. yanıt",
        )
        line("TARGET_P95_MS", f"{cfg.get('TARGET_P95_MS', '-')} ms")
        line("MAX_RSS_MIB", f"{cfg.get('MAX_RSS_MIB', '-')} MiB")
        line("MAX_VRAM_MIB", f"{cfg.get('MAX_VRAM_MIB', '-')} MiB")
    else:
        line("Kaynak bütçesi", "-")

footer()
