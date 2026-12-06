# Test ve kabul planı
Her fazda önce işlev, sonra test, sonra gerçek kabul. Mock yalnızca izole birim testi için; gerçek model kabulünün yerine geçmez.
- Unit: altı modül, branch coverage ≥%80, boş/uzun girdi, geçersiz JSON, düşük güven, token limiti, üç öneri kuralı.
- Contract: versioned DTO ve OpenAPI, FK ve idempotency, hata şeması.
- Integration: gerçek Qwen + FastAPI + SQLite + Streamlit tam sekiz adım, yeniden başlatma ve migration.
- Security: SECURITY.md riskleri, log sızıntısı, dış ağ sıfır (loopback izinli).
- Quality: Türkçe golden set, bağlamsal uygunluk, çeşitlilik, kısıt korunumu ve manuel prompt yazma karakter/süre karşılaştırması.
- Performance: cold start, token sayıları, p95, peak bellek ve disk; gerçek donanım, model/config/seed kayıtları.
F11: baseline ve ablation; ölçüm verisi yerel kalır, paylaşılacak kanıt anonim olmalıdır. F12: CONSTRAINTS §11.7/15/19. Bu PR hiçbir testin geçtiğini iddia etmez.
