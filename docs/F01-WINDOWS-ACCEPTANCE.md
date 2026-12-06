# F01.10 — Windows yerel model hazırlama ve gerçek kabul otomasyonu

Durum: Otomasyon önerisi. Gerçek Windows/CUDA ve Qwen çalıştırması bekliyor; F02 bloke.

## Ön koşullar
- Windows x64, CPython 3.11 x64 (py.exe), Visual Studio 2022 Build Tools C++ x64, CMake; komutları x64 Native Tools ortamında açılan PowerShell'de çalıştır.
- CUDA için uyumlu NVIDIA sürücüsü, CUDA Toolkit ve nvcc; hedef RTX 4070. CPU modu ayrı seçilebilir, otomatik fallback yok.
- Güvenilir yerel fiziksel disk; UNC, ağ sürücüsü, reparse point/symlink, eşzamanlı dosya değişikliği yok. Yeterli boş alan: model 1.28 GB, ayrıca kaynak, wheel'ler, venv'ler ve C++ derleme geçici alanı gerekir.
- Hazırlık sırasında internet; gerçek çalıştırma sırasında ağ kapalı. Otomasyon çalışma zamanı ağ yasağını kaldırmaz.

## 1. Bir defalık hazırlık (internet açık)

```powershell
powershell.exe -NoProfile -File .\scripts\f01-windows.ps1 -Action Prepare -Backend CUDA
```

CPU istenirse yalnızca -Backend CPU seç. Her backend için ayrı bundle, wheelhouse ve runtime venv. Tek model dosyası paylaşılır; sabit SHA-256 ve boyut kontrolü geçmeden kullanılmaz. Mevcut model geçersizse üzerine yazılmaz; sorun giderildikten sonra yeni -Bundle etiketiyle tekrar çalıştır. Kısmi indirmeler .partial olarak kalabilir; elle temizle. Script silme yapmaz. Örneğin -Bundle retry1 seçildiyse Accept'te de aynı etiket kullanılmalı.

Prepare yalnız bu açık komutta indirir:
1. Sabit Qwen GGUF (yoksa) geçici dosyaya indirilir, doğrulandıktan sonra atomik isim değişikliği yapılır.
2. PyPI sabit runtime 0.3.38 sdist SHA-256 indirmeden önce metadata ile eşleştirilir ve çalıştırılmadan önce gerçek dosya hash'i kontrol edilir.
3. CPU/CUDA ayrı derlenir. Diğer sekiz değil, lock içindeki runtime dışı 7 bağımlılık wheel olarak alınır; paket envanteri tam pin setiyle eşleştirilir.
4. Yerel wheel SHA-256 lock üretilir. Yeni runtime venv'e --no-index --no-deps --only-binary :all: --require-hashes ile yerel kurulum yapılır ve pip check çalışır.
5. Hazır marker, config ve rapor oluşturulur. Native model yüklenmez; bu aşama F01 kabulü değildir.

PyPI sdist kaynağı: https://pypi.org/project/llama-cpp-python/0.3.38/ . Hash kilidi: https://pip.pypa.io/en/stable/topics/secure-installs/ . Wheel hash'leri yerelde üretilir; bağımsız yayıncı attestasyonu değildir. Build-isolation transitive bağımlılık kilidi, derleyici/CUDA sürümü ve tüm lisans kayıtları henüz gerçek cihazda doğrulanmamıştır. CUDA wheel oluşturma, Python launcher ve MSVC/CMake gereksinimleri cihazda test edilmelidir.

## 2. Çevrimdışı smoke ve kanıt (internet kapalı)
Wi-Fi/Ethernet dahil etkin sanal/VPN adaptörlerini kendin devre dışı bırak; script adaptörleri değiştirmez. Get-NetAdapter -IncludeHidden üzerinden tüm Up adaptörleri konservatif biçimde reddeder. Bu nedenle bağlı sanal adaptörler de engel olabilir. İşletim sistemi paket/bağlantı gözlemini önceden başlat (örneğin Pktmon/Wireshark ve süreç bağlantı gözlemi). Dış trafik sıfır olduğunu ayrıca doğrula. Script ağ testi için ping/DNS/HTTP yapmaz.

```powershell
powershell.exe -NoProfile -File .\scripts\f01-windows.ps1 -Action Accept -Backend CUDA -Runs 5
```

Accept hiçbir paket indirme, pip kurulumu, derleme, ağ ayarı değiştirme veya fallback yapmaz. Bundle marker, kaynak hash, model boyutu/hash, wheel envanteri ve lock hash, kurulu paket sürümleri doğrulanır; Python ağ guard ile native import kontrolü, gerçek birim testleri ve llm.smoke çalışır. Adapter snapshot önce/sonra alınır; native ağ gözlemi yerine geçmez. CUDA modunda nvidia-smi donanım/driver bilgisi kaydedilir; bu tek başına GPU offload kanıtı değildir.

## 3. Yerel rapor
```text
local_data/f01/
  bundles/cuda-default/
    prepared.json
    wheels.json
    install.lock.txt
    wheels/
    build/
    runtime/
  reports/cuda-default-<run-id>/
    report.json
    real-smoke.stdout.log
    real-smoke.stderr.log
    unit-tests.stdout.log
    unit-tests.stderr.log
    ...
config.f01-cuda-default.local.json
```

report.json içinde aşama, çıkış kodları, hash'ler, model ölçümü, adapter snapshot, gerçek smoke JSON ve açık kabul koşulları yer alır. Komut başarısızsa exit 1 ve hata kaydı; rapor dizini oluşturulamamışsa yalnız terminal hatası. Prepare başarılıysa prepared_not_accepted; Accept otomatik kontrolleri geçerse automated_checks_passed_manual_acceptance_pending. Her durumda f01_real_acceptance=pending_owner_review, f02_blocked=true. WDDM altında NVML VRAM ölçümü yoksa CUDA smoke nonzero olabilir; ölçüm yokluğu sıfır VRAM anlamına gelmez. Hazırlık raporu ile kabul raporunu bir arada incele. Hiçbir rapor otomatik commit/upload edilmez.

## 4. Manuel gerçek kabul
- Gerçek Türkçe yanıtın doğruluğunu, native tokenizer ve context davranışını incele.
- CUDA için gerçek offload, VRAM ve sürücü/derleyici kayıtlarını incele. CPU ve CUDA karıştırılmaz.
- Dış trafik gözlem kanıtı, paket kilitleri ve lisans kayıtlarını doğrula. Adapter snapshot veya Python guard tek başına yeterli değildir.
- Kurulum ile gerçek cihaz sonuçları ve sahip onayı olmadan F01 tamamlanmış sayılmaz. F02'ye geçilmez.

## Bu PR için yapılan testler
Linux CPython 3.13.5: python -m unittest discover -s tests -v (yalnız yeni test_f01_wheels.py, 7/7 PASS); python -m compileall -q scripts tests PASS. Testler sentetik wheel arşivleriyle bütünlük/lock algoritmasını doğrular, gerçek model veya paket kurulumu değildir. PowerShell 5.1/7, Windows, CUDA, gerçek GGUF ve native OS trafik izleme bu ortamda çalıştırılmadı. Önceki PR #4'ün 11/11 altyapı sonucu ayrıdır; bu PR'da yeniden çalıştırılmadı. Yeni iki Python dosyasının yerel Git blob SHA'ları GitHub ile eşleşti.
