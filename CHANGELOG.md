# Changelog

## Unreleased — F01.10 Windows kabul otomasyonu
- Explicit Prepare ve offline Accept, CPU/CUDA ayrı bundle, SHA-256 model/source/wheel kayıtları ve hash kilitli yerel wheel kurulumu.
- Yerel kabul raporu; manuel native ağ/offload/yanıt/lisans incelemesi zorunlu.
- 7 yeni wheel evidence testi geçti. PowerShell/Windows/CUDA gerçek çalıştırması bekliyor; F02 bloke.

## Unreleased — F01 teknik denetim
- Python loopback guard, Windows path, manifest değişimi ve tokenizer kontrolleri sertleştirildi.
- Smoke gate, memory sample counters ve Windows wheel provenance kılavuzu eklendi.
- Linux ortamında 11/11 altyapı testi geçti; eksik model smoke negatif testi beklendiği gibi exit 1. Gerçek kabul bekliyor.

## Unreleased — F01 önerisi
- Sabit Qwen3.5-2B GGUF manifesti, local runtime, token budget, offline Python guard ve ölçüm altyapısı.
- Yerel smoke CLI, örnek config ve izole testler.
- Gerçek model ve cihaz kabulü bekliyor; F02 başlanmadı.

## F00
- Repo adı IntentFlow; akademik ad ACPQE-2B.
- Kapsam ve ajan sözleşmesi, F00–F12 planları; PR #2 merge edildi.
