# F01 — Gerçek yerel model kurulum ve kabul kılavuzu

## Ön hazırlık (internet yalnızca provisioning sırasında)
Windows CPython 3.11 x64 önerisi. CUDA build için CUDA Toolkit, MSVC Build Tools ve CMake gerekir; CPU build için CUDA gerekmez. Model dosyası repoya commit edilmez. Modeli model-manifest.json içindeki sabit artifact adresinden elle indir ve models/Qwen3.5-2B-Q4_K_M.gguf konumuna koy. Beklenen SHA-256 model-manifest.json içindedir; PowerShell Get-FileHash ile karşılaştır.

```powershell
py -3.11 -m venv .venv
.venv\Scripts\python.exe -m pip wheel -r requirements-f01.lock.txt -w wheelhouse
.venv\Scripts\python.exe -m pip install --no-index --find-links wheelhouse -r requirements-f01.lock.txt
.venv\Scripts\python.exe -m pip check
Copy-Item config.example.json config.local.json
```

CUDA build istenirse wheel hazırlığı öncesinde yeni/temiz wheelhouse kullan ve $env:CMAKE_ARGS="-DGGML_CUDA=ON" ayarla. CUDA wheel ile CPU wheel aynı dosya adına sahip olabilir; ayrı wheelhouse kullan. GPU için config.local.json içinde N_GPU_LAYERS=-1. Gerçek cihazda wheel oluşturulmadı; dependency pinleri önerilen sürüm kilididir, platform build hashleri ve build bağımlılığı çözümü henüz doğrulanmadı.

## Ağ kapalı gerçek kabul
İnternet bağlantısını kapat ve OS firewall/izolasyon ile Python sürecinin dış trafiğini engelle (loopback daha sonraki fazlar için izinli). Native trafik gözlemi için Windows Pktmon/Wireshark veya eşdeğer araçla tüm harici adaptörleri ve DNS/HTTP/TCP girişimlerini izle. Python audit guard yerel proses içi savunmadır, native sandbox değildir. Gerçek test sırasında dış bağlantı gözlemi sıfır olmalıdır.

```powershell
.venv\Scripts\python.exe -m unittest discover -s tests -v
.venv\Scripts\python.exe -m llm.smoke --config config.local.json --runs 5
```

Smoke komutu gerçek model yoksa nonzero ve yerel error_code döndürür. Model yüklenirse gerçek Türkçe metin ve model/checksum/config/seed/latency/token/örneklenen peak RSS/VRAM raporu üretir. NVML per-process VRAM Windows WDDM'de desteklenmeyebilir; null asla sıfır sayılmaz. p95 küçük örneklemde keşif metriğidir. Token throughput uçtan uca oran; saf decoder TPS değildir. 50ms memory sampling anlık peak'i kaçırabilir. Resource budget kontrolleri ölçüm sonrası; hard OS resource cap değildir.

## Kabul kanıtı
- [ ] Sabit artifact SHA-256 ve boyut doğrulandı.
- [ ] Gerçek model CPU/CUDA ile yüklenip Türkçe anlamlı yanıt üretti.
- [ ] Tokenizer, template ve budget gerçek modelde doğrulandı.
- [ ] Gerçek latency, token ve memory kayıtları alındı; GPU hedefleniyorsa VRAM kanıtı mevcut.
- [ ] Ağ kapalı çalıştırma ve OS-native trafik gözlemi sıfır.
- [ ] Eksik/bozuk modelde açık hata ve fallback yok.
- [ ] Kurulum lock/wheel hashleri ve lisans kayıtları doğrulandı.

Örnek yapılandırma hedefleri başlangıç tahminidir, ölçülmüş performans değildir. Smoke çıktısı kişisel konuşma içermez; yerel kalır. SQLite model_runs kalıcılığı F02 sorumluluğudur; F01 yalnızca yapılandırılmış ölçüm üretir. JSON config/manifest kalıcı kullanıcı belleği değildir.
