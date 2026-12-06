# Operasyon taslağı
F01/F02/F09'da doğrulanmış Windows kurulum ve çalıştırma komutları eklenir. Ön hazırlıkta model ve bağımlılıklar alınabilir; çalışma zamanında indirme, telemetri veya dış ağ yok. Model dosyaları repo dışında yerelde, doğrulanmış checksum ile hazırlanır. FastAPI ve Streamlit yalnızca 127.0.0.1; local config validation.
Başlatma sırası: model/config doğrula → migration → backend health → UI. Model/DB/config yoksa yerel hata. Yedekleme SQLite'ın güvenli backup yöntemiyle; WAL dahil tutarlılık, restore testi, silme/export ve log sınırı F02/F08/F12'de kanıtlanır. Henüz kurulum denenmedi.

## F01
[Gerçek yerel model hazırlama ve kabul kılavuzu](docs/F01-LOCAL-RUN.md). Kurulum komutları öneridir, Windows cihazında henüz doğrulanmadı.
