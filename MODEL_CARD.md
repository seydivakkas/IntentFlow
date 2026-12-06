# Model kartı — F01 uygulama önerisi

| Alan | Değer |
|---|---|
| Model | Qwen/Qwen3.5-2B (post-trained) |
| Upstream lisans | Apache-2.0 |
| GGUF dönüşümü | unsloth/Qwen3.5-2B-GGUF, Q4_K_M |
| Artifact revision | e16cafb2dd14c4371d49ba6447e0e9cb558b4bc9 |
| SHA-256 | aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223 |
| Boyut | 1,280,835,840 byte (yayıncı pointer) |
| Runtime | llama-cpp-python 0.3.38 (MIT) |
| Tokenizer | GGUF yerel tokenizer; Qwen text-only non-thinking format |
| Bağlam | Varsayılan 4096 runtime, 3072 input bütçesi |
| Gerçek donanım, kalite, p95, VRAM | Ölçülmedi |

Kaynaklar: https://huggingface.co/Qwen/Qwen3.5-2B ; https://huggingface.co/Qwen/Qwen3.5-2B/blob/main/LICENSE ; https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/blob/e16cafb2dd14c4371d49ba6447e0e9cb558b4bc9/Qwen3.5-2B-Q4_K_M.gguf ; https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/chat_template.jinja .
Yayıncı metadata doğrulandı; yerel ağırlık dosyası bu ortamda mevcut değil. Modelin halüsinasyon, Türkçe doğruluk, JSON uyumu ve quantization etkisi gerçek kabul/benchmark'ta değerlendirilmelidir. Alternatif model, remote inference ve fine-tuning yok.
