# ADR 0006 — Yerel Ollama (127.0.0.1:11434) Adaptörü ve 24 Kategorilik Niyet Taksonomisi

## Durum
Onaylandı (Repo sahibi açık onayı ile geliştirme dalında uygulandı).

## Bağlam
1. Repo sahibinin cihazında Ollama üzerinde indirilmiş yerel modeller (`qwen3.5:4b`, `qwen2.5:7b`, `hati-glint-sql:latest`, `gemma4:12b`, `qwen3.6:latest`) bulunmakta olup sahibi bu modelleri arayüzden tek tıkla seçip test edebilmek istedi.
2. Mevcut 9 niyet kategorisi teknik ve gündelik akışlar için dar kaldığından 24 kategorilik kapalı taksonomiye genişletilmesi istendi.

## Karar
1. `llm/ollama.py` ile yalnızca yerel loopback (`127.0.0.1:11434`) üzerinden çalışan, sıfır harici kütüphane bağımlılıklı ve dış ağa çıkmayan `OllamaModel` adaptörü eklendi.
2. `GET /v1/models` hem yerel Ollama'daki indirilmiş modelleri hem de `models/` altındaki `.gguf` dosyalarını gerçek zamanlı listeler; `PUT /v1/config` ile `MODEL_PROVIDER` (`ollama` / `gguf`) ve `OLLAMA_MODEL` / `MODEL_PATH` canlı değiştirilebilir.
3. `acpqe/contracts.py`, `templates.py` ve `intent_prediction.py` içindeki kapalı taksonomi 9'dan 24 kategoriye çıkarıldı; mevcut 9 anahtar korundu ve `prompt_templates` `REGISTRY` hash uyumluluğu bozulmadı.
4. `CONSTRAINTS.md` v1.0 resmi kabul kapıları (Qwen3.5-2B + `llama-cpp-python` + `strict_manifest=True`) aynen korunur.
