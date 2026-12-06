"""P06 · Sistem ve performans (RUNTIME)."""
from __future__ import annotations

import streamlit as st
from frontend.common import bar, footer, line, page_header, settings, tiles, view
from frontend.formatting import backend_mode, latest_metrics, mib, short_hash

page_header("P06 · RUNTIME", "Sistem ve performans")

cfg = settings()
ctx = view()
api_ok = bool(ctx.get("api_ok"))
health = ctx.get("health") or {}
data = ctx.get("data") or {}
latest = data.get("latest") or {}
metrics = latest_metrics(latest.get("model_runs"))

gpu_label = "Tümü" if cfg.N_GPU_LAYERS == -1 else str(cfg.N_GPU_LAYERS)
tiles([
    ("Backend", backend_mode(cfg), "Yapılandırma"),
    ("Context", cfg.N_CTX, "Kapasite"),
    ("GPU katmanı", gpu_label, "Yapılandırma"),
])

with st.container(border=True):
    st.subheader("Servis durumu")
    model_short = short_hash(health.get("model", cfg.MODEL_VERSION), 24)
    acceptance_note = "gerçek kabul bekliyor" if health.get("real_acceptance") else "doğrulanmadı"
    line("Yerel LLM", f"{model_short} · {acceptance_note}" if api_ok else "Erişilemiyor")
    line("FastAPI", "Hazır" if api_ok else "Erişilemiyor")
    line("SQLite", "Erişilebilir" if api_ok else "Bilinmiyor")
    line("Streamlit", "Çalışıyor")
    line("Native ağ izolasyonu", "Doğrulanmadı")

latency = f"{metrics['latency_ms']:.1f} ms" if "latency_ms" in metrics else "—"
tps = f"{metrics['tokens_per_second_end_to_end']:.2f}" if "tokens_per_second_end_to_end" in metrics else "—"
ram = mib(metrics.get("peak_rss_bytes_sampled"))
vram = mib(metrics.get("peak_vram_bytes_sampled"))

tiles([
    ("Son gecikme", latency, "Son model çağrısı" if latency != "—" else "Ölçülmedi"),
    ("Token/sn", tps, "Uçtan uca" if tps != "—" else "Ölçülmedi"),
    ("Peak RAM", ram, "Örneklenmiş" if ram != "—" else "Ölçülmedi"),
    ("Peak VRAM", vram, "Örneklenmiş" if vram != "—" else "Ölçülmedi"),
    ("Hit@3", "—", "F11 benchmark"),
    ("MRR", "—", "F11 benchmark"),
])

with st.container(border=True):
    st.subheader("Kaynak bütçesi")
    budget_used = cfg.MAX_CONTEXT_TOKENS + cfg.MAX_RESPONSE_TOKENS
    st.caption(f"Girdi + maksimum yanıt: {budget_used} / {cfg.N_CTX}")
    bar(budget_used / max(cfg.N_CTX, 1))
    line("TARGET_P95_MS", f"{cfg.TARGET_P95_MS} ms")
    line("MAX_RSS_MIB", f"{cfg.MAX_RSS_MIB} MiB")
    line("MAX_VRAM_MIB", f"{cfg.MAX_VRAM_MIB} MiB")
    st.caption("Yapılandırma sınırı, ölçüm değil.")

footer()
