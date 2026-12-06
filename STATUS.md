# Proje Durumu

PR #8: Normal turda tek modelle iki çağrı ve proje sahibinin onayıyla Qwen3.5-4B pinleri ([ADR 0005](ADR/0005-qwen35-4b.md)). Gerçek 4B çıkarımı ve Windows/CUDA kabulü bekliyor.

F00: PR #2 merge edildi. PR #3/#4/#5 merged görünüyordu; main a90f8f0 ağacında #4/#5 içerikleri eksikti. 485919f commit'i ile #5 ağacı geri taşındı. ADR 0004: kullanıcı bütün fazların kaynak kodunu önce, gerçek cihaz kabulünü kendi PC'sinde sonra istedi. Bu önceki PR’larda CONSTRAINTS.md değişmedi.

| Faz | Implementasyon | Gerçek kabul |
|---|---|---|
| F00 | Kapsam ve çalışma akışı | Merge var |
| F01 | Runtime, audit ve Windows betiği geri taşındı | Gerçek model/Windows/CUDA/offline bekliyor |
| F02 | SQLite migration, FastAPI | Bekliyor |
| F03 | Token bütçeli ContextSnapshot | Bekliyor |
| F04 | Taksonomi, local model JSON analizi ve heuristic fallback | Bekliyor |
| F05 | Üç aday, şema, bounded retry, bağlam fallback | Bekliyor |
| F06 | Deterministik ranking ve skor özellikleri | Bekliyor |
| F07 | Tıklama, template/hash, idempotency, inference bağlantısı | Bekliyor |
| F08 | SQLite consent/epoch/feedback/reset/export | Bekliyor |
| F09 | Bağımsız Streamlit, yerel API | Bekliyor |
| F10 | Gerçek API kabul çalıştırıcısı ve testler | Bekliyor |
| F11 | Başlangıç benchmark ve kontrollü ranking ablation | Bekliyor; bağımsız insan değerlendirmesi gerekli |
| F12 | Release checklist/handoff | Yayınlanmadı; BLOKE |

Yeni kodlar bu PR'da yazıldı; Windows, paket çözümü, yeni testler, Qwen inference, UI, benchmark, OS ağ izolasyonu çalıştırılmadı. Önceki PR #4 11/11 ve #5 7/7 kayıtları tarihsel; yeni commit'in kanıtı değildir. [PC ajanı](docs/PC-AGENT-ACCEPTANCE.md).
