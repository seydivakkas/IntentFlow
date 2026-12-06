# Proje Durumu

F00: PR #2 merge doğrulandı (3e65a89e7df152c065e068e64954eae404eca1f3). Kullanıcı F01 başlatma talebiyle ilerleniyor. Kapsamın açık ADR yorumları saklıdır.

| Faz | Durum | Kanıt |
|---|---|---|
| F00 | Merge edildi | [PR #2](https://github.com/seydivakkas/IntentFlow/pull/2) |
| F01 | PR #3 + #4 denetimi + Windows otomasyon önerisi; gerçek kabul bekliyor | docs/F01-LOCAL-RUN.md, model-manifest.json |
| F02 | Başlanmadı | Henüz kabul kaydı yok |
| F03 | Başlanmadı | Henüz kabul kaydı yok |
| F04 | Başlanmadı | Henüz kabul kaydı yok |
| F05 | Başlanmadı | Henüz kabul kaydı yok |
| F06 | Başlanmadı | Henüz kabul kaydı yok |
| F07 | Başlanmadı | Henüz kabul kaydı yok |
| F08 | Başlanmadı | Henüz kabul kaydı yok |
| F09 | Başlanmadı | Henüz kabul kaydı yok |
| F10 | Başlanmadı | Henüz kabul kaydı yok |
| F11 | Başlanmadı | Henüz kabul kaydı yok |
| F12 | Başlanmadı | Henüz kabul kaydı yok |

F01 yerel gerçek model smoke, runtime kurulumu, OS network evidence ve performans ölçümleri çalıştırılmadı. F02'ye geçilmez. Model ve kullanıcı verisi depoya eklenmez.

Teknik denetim: docs/F01-AUDIT.md. 11/11 yerel altyapı testi geçti (12 kaynak/config/test blob eşleşmesi); gerçek cihaz kabulü yapılmadı; F02 bloke.

F01.10 Windows otomasyonu: docs/F01-WINDOWS-ACCEPTANCE.md. 7/7 yeni Python wheel-evidence testi geçti; PowerShell/Windows/CUDA ve gerçek model kabulü çalıştırılmadı. F02 bloke.
