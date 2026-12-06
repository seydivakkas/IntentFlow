# Model kartı — F01 bekleniyor
Sabit model: Qwen3.5-2B. Alternatif LLM yok. Yerel backend kontrollü runtime; Ollama ve LM Studio bağımlılığı yok. Fine-tuning yok.
| Alan | Durum |
|---|---|
| Resmi model kaynağı/revision | F01 doğrulanacak |
| Lisans ve dağıtım koşulları | F01 doğrulanacak |
| Dosya yolu, boyut, SHA-256 | F01 gerçek dosyadan kaydedilecek |
| Runtime ve quantization | F01 ADR ile seçilecek |
| Tokenizer, chat template ve context | F01 doğrulanacak |
| Donanım, seed, generation params, p95/VRAM | Ölçülmedi |
Küçük modelde hatalı JSON, bağlam kaybı ve halüsinasyon mümkündür. Kısa şablon, doğrulama ve yerel fallback gerekir. Model çalıştığı iddia edilmez.
