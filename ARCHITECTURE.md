# Mimari tasarım — F00 önerisi

Kullanıcı cihazı dışına hiçbir çalışma zamanı verisi çıkmaz. Loopback üzerinden Streamlit → FastAPI → orkestrasyon → yerel Qwen3.5-2B ve SQLite. UI yalnızca sunum; çekirdek iş backend'de. Başka model, dış araç veya web yok.

```mermaid
flowchart TD
  U[Kullanıcı] --> S[Streamlit]
  S <-->|127.0.0.1| A[FastAPI /v1]
  A --> O[Orkestrasyon]
  O --> L[Qwen3.5-2B yerel runtime]
  O --> C[M01 Context Intelligence]
  C --> I[M02 Intent Prediction]
  I --> N[M03 Next Query Generation]
  N --> R[M04 Adaptive Ranking]
  R --> S
  S -->|Öneri tıklaması| A
  O --> P[M05 Dynamic Prompt Expansion]
  P --> L
  O --> B[M06 Behavioral Learning]
  B --> R
  O <--> D[(SQLite)]
```

## Sözleşmeler
ContextSnapshot → IntentResult → CandidateQuery (tam üç) → RankedSuggestion → ExpandedPrompt → ModelRun. BehaviorEvent, tıklama ve izinli geri bildirimle ranking istatistiğini günceller. correlation_id ile izlenir. Model çağrıları serialize edilir; başarısızlık açık yerel hata. Model metni hiçbir zaman komut olarak yürütülmez.

## API önerisi (F02/F07)
POST /v1/conversations; GET /v1/conversations/{id}; POST /v1/conversations/{id}/messages; POST /v1/conversations/{id}/suggestions/{suggestion_id}/execute; POST /v1/feedback; GET /v1/health. Execute stale öneriyi reddeder ve idempotency key kullanır. Hata DTO: error_code, message, correlation_id, timestamp.

## Planlanan klasörler
backend/, acpqe/{context_intelligence,intent_prediction,next_query_generation,adaptive_ranking,dynamic_prompt_expansion,behavioral_learning}/, llm/, memory/, frontend/, tests/, benchmarks/. F01–F09 gerçek kodla oluşturulur; boş klasörler işlev sayılmaz.

Çelişki notu: kapsam §3 Docker network none önerisi ile ayrı loopback servisleri aynı ağ ad alanında olmalıdır. Dış trafik sıfır; yerel loopback istisnadır. Kapsam metni değiştirilmedi; yorum sahibin onayına tabidir.

## Dikey dilim
`backend/service.py` orkestrasyon, `acpqe/` altı modül, `LocalModel.generate` gerçek Qwen bağlantısı. Cevap ve üç aday izlenebilir; geçerli üçlü yoksa açık hata ve sıfır kart. `frontend/app.py` yerel HTTP ve plain text render. Test fixture yalnız testlerde. Native güvenlik kabulü açık.

## Normal tur: tek model, iki çağrı
1. Yerel Qwen kullanıcı sorgusunu yanıtlar; servis metni kaydeder.
2. Servis son soru ve yanıttan sınırlı bir bağlam oluşturur. Aynı Qwen bir JSON nesnesinde niyet, güven ve üç farklı öneri döndürür. Doğrulama ve sıralama Python'da yapılır. Streamlit, yanıtın altında üç kart gösterir.

Geçersiz öneri çıktısında yalnız bir yerel tekrar yapılabilir (CONSTRAINTS, M03 yeniden deneme kuralı); sonra mevcut bağlamsal fallback ya da açık hata. Yanıt bu durumda kaybolmaz. Kart tıklanınca mevcut genişletme şablonu çalışır ve yeni bir tur başlar; tıklanmayan öneri modelde çalıştırılmaz.
