# F01 — Gerçek yerel model kurulum ve kabul kılavuzu

Windows için yeni önerilen otomasyon: [F01.10 Windows hazırlık ve kabul](F01-WINDOWS-ACCEPTANCE.md). Aşağıdaki manuel işlemler referans olarak korunur.

## Ön hazırlık (internet yalnızca provisioning sırasında)
Windows CPython 3.11 x64 önerisi. CUDA build için CUDA Toolkit, MSVC Build Tools ve CMake gerekir; CPU build için CUDA gerekmez. Model dosyası repoya commit edilmez. Modeli model-manifest.json içindeki sabit artifact adresinden elle indir ve models/Qwen3.5-2B-Q4_K_M.gguf konumuna koy. Beklenen SHA-256 model-manifest.json içindedir; PowerShell Get-FileHash ile karşılaştır.

```powershell
py -3.11 -m venv .venv
.venv\Scripts\python.exe -m pip download --no-deps --no-binary llama-cpp-python llama-cpp-python==0.3.38 -d wheelhouse/source
$expected = "0570c9736b5e2a239b651da18687238eeba7fc2369dcdfd8cbb009dc1321e23f"
$actual = (Get-FileHash wheelhouse/source/llama_cpp_python-0.3.38.tar.gz -Algorithm SHA256).Hash.ToLower()
if ($actual -ne $expected) { throw "Runtime source checksum mismatch" }
$env:CMAKE_ARGS = "-DGGML_CUDA=OFF"  # CPU. CUDA için ON, ayrı wheelhouse ve temiz venv.
.venv\Scripts\python.exe -m pip wheel --no-cache-dir -r requirements-f01.lock.txt wheelhouse/source/llama_cpp_python-0.3.38.tar.gz -w wheelhouse/cpu
Get-ChildItem wheelhouse/cpu/*.whl | Get-FileHash -Algorithm SHA256 | Format-Table -AutoSize
.venv\Scripts\python.exe -m pip install --no-index --only-binary :all: --find-links wheelhouse/cpu -r requirements-f01.lock.txt
.venv\Scripts\python.exe -m pip check
Copy-Item config.example.json config.local.json
```

CUDA build istenirse x64 Native Tools ortamında nvcc --version ve nvidia-smi kontrol et, yeni/temiz wheelhouse ve venv kullan, CMAKE_ARGS içindeki GGML_CUDA=ON olarak değiştir ve wheelhouse/cpu yerine wheelhouse/cuda kullan. CUDA ve CPU wheel aynı dosya adına sahip olabilir; cache devre dışıdır. PyPI source SHA-256 kontrolü wheel provenance veya build dependency lock değildir. https://pypi.org/project/llama-cpp-python/0.3.38/ GPU için config.local.json içinde N_GPU_LAYERS=-1. Gerçek cihazda wheel oluşturulmadı; dependency pinleri önerilen sürüm kilididir, platform build hashleri ve build bağımlılığı çözümü henüz doğrulanmadı.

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

## Denetim sonrası notlar
Smoke çıkış kodu p95 hedef aşımı, kesilmiş yanıt, GPU ölçüm yokluğu, RSS ölçüm yokluğu veya Python dış ağ girişiminde nonzero olur. Exit 0 yalnız otomatik kontrollerdir; Türkçe yanıt incelemesi, gerçek CUDA offload (native log/build bilgisi, GPU gözlemi), OS paket gözlemi ve gerçek cihaz kabulü ayrıca gerekir. RSS/VRAM sample counts ve error counts eksik ölçümü teşhis eder. Model dosyasının doğrulama-yükleme aralığında başka bir süreç tarafından değiştirilemeyeceği güvenilir yerel dizin/izinler gerekir. Python guard native kod, önceden açık socket, SMB/mapped drive veya başka süreçler için güvenlik sınırı değildir; yerel fiziksel disk ve OS izolasyonu zorunludur. Disk bütçesi model dosyasını sınırlar, toplam veri büyümesi F02'ye aittir. 5 tekrar aynı sabit prompt için reset çağrısı yapılır; gerçek cold/warm ve p95 benchmark ayrı F11 işidir.
