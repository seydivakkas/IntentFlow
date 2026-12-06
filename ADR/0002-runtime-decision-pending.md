# ADR 0002 — Yerel runtime seçimi

Durum: F01 implementasyon önerisi; gerçek cihaz kabulü bekleniyor.
Seçim: llama-cpp-python 0.3.38, backend içi Llama nesnesi; ayrı sunucu, Ollama, LM Studio, ücretli API yok. Qwen3.5-2B Q4_K_M GGUF (Unsloth dönüşümü, aynı Qwen checkpoint ailesi; sabit artifact revision/hash). Model upstream Apache-2.0, Python binding MIT. Kaynak: https://huggingface.co/Qwen/Qwen3.5-2B ve https://pypi.org/project/llama-cpp-python/0.3.38/.
GGUF gömülü tokenizer ile doğrudan token dizisi; resmi Qwen3.5 text-only chat formatı ve non-thinking generation. Başlangıç 4096 context, CPU default; RTX 4070 için CUDA build ve N_GPU_LAYERS=-1 opsiyonel. Quantization kalite/VRAM/latency farkı ölçülmedi.
Python audit guard savunma katmanıdır; native C/C++ için OS ağ izolasyonu ve trafik gözlemi zorunlu. Gerçek model dosyası, wheel build/lock çözümü, inference, GPU offload ve offline kabul bu PR ortamında doğrulanmadı. F02'ye geçmeden F01 kabulü gerekir.
