# ADR 0005 — Dinamik Yerel Yapılandırma ve Yerel GGUF Model Seçimi

## Durum
Önerildi — Repo sahibi talebi doğrultusunda geliştirme dalında (`feature/f09-studio-ui`) uygulandı; `CONSTRAINTS.md` v1.0 kabul kapıları (`strict_manifest=True`) korunur.

## Bağlam
Repo sahibi, yerel LLM modelleriyle (`models/*.gguf`) sistemi etkileşimli olarak test edebilmek ve çalışma zamanı parametrelerini (Temperature, Top-P, Seed, CPU/CUDA, GPU katmanları, token bütçeleri, niyet eşiği, ranking ağırlıkları, öğrenme parametreleri) arayüzden canlı olarak değiştirebilmek istedi.

## Karar
1. `GET /v1/models` proje kökündeki `models/` klasörünü gerçek zamanlı tarar; statik veya sahte model profilleri sunulmaz.
2. `GET /v1/config` ve `PUT /v1/config` ile tüm çalışma zamanı ayarları doğrulanarak SQLite'ta (`config_snapshots` + `audit_logs`) kalıcı hale getirilir ve çalışan `Service` + `LocalModel` örneğine uygulanır.
3. F01 sıkı kabul testleri (`LocalModel.load(strict_manifest=True)` ve `Settings` doğrulaması) değişmeden korunur; kullanıcı arayüzden farklı bir yerel `.gguf` dosyası seçtiğinde `LocalModel.reload(..., strict_manifest=False)` yalnızca `models/` altındaki symlink'siz yerel `.gguf` dosyalarını yükler ve dış ağ erişimi yapmaz.
4. Model dosyası diskte yoksa veya `llama-cpp-python` kurulu değilse backend çökmeden `model_loaded=False` durumunda açılır; sahte/demo yanıt asla üretilmez.

## Sonuçlar
- `P07` ve `P08` sayfaları %100 gerçek backend verisiyle etkileşimli çalışır.
- F10–F12 v1.0 resmi kabul kapıları yine `Qwen3.5-2B` ve `strict_manifest=True` ile yürütülür.
