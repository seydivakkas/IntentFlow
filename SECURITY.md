# Güvenlik taslağı
Varlıklar: yerel konuşma, davranış, model, config ve audit. Sınır: loopback; dış ağ yok. Riskler: prompt injection, çapraz konuşma sızıntısı, SQL injection, XSS, path traversal, log injection, token/VRAM tükenmesi, stale/duplicate click, model dosyası değiştirme.
Kontroller: veri/talimat ayrımı, Pydantic ve şema doğrulama, parametreli SQL, yol allowlist, UI güvenli render, redaction, dosya izinleri, checksum, boyut/token limiti, inference lock, correlation ID ve idempotency, yerel reset/export.
F10'da gerçek ağ izleme ve saldırı senaryoları. Güvenli fallback üretilemezse açık hata. Telemetri kapalı. Threat model ve uygulanan kontroller henüz doğrulanmadı.
