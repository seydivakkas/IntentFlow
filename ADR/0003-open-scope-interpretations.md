# ADR 0003 — Açık yorumlar (onay bekliyor)

Kapsam metni değiştirilmeden çözülmesi gereken noktalar:
- §5.3 tam üç öneri kuralı ile güvenlik/başarısızlık: başarılı turlarda tam üç; güvenli üçlü üretilemiyorsa açık hata ve hiçbir öneriyi geçerliymiş gibi gösterme.
- §3 dış ağ yasağı ile loopback: yalnızca local IPC izinli. Docker network none ayrı konteyner iletişimi için uygun olmayabilir.
- §8.3 determinizm: donanım/runtime ve öğrenme state snapshot dahil edilerek ölçülmeli, bit düzeyinde garanti varsayılmamalı.
- §7.3 append-only audit ile silme hakkı: hassas içerik silinmeli, audit minimum anonim kayıtla sınırlanmalı.
- §1/4.5 diğer proje bağımlılığı yasağı, açık kaynak üçüncü taraf kütüphaneler izniyle birlikte yorumlanmalı; sahip açıklaması gerekir.
- Proje lisansı sahibi tarafından seçilmeli; tahmin edilmez. F12 kapısı öncesi tamamlanmalı.
