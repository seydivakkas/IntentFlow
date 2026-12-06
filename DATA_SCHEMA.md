# SQLite veri tasarımı — öneri
F02'de versioned migration ve Pydantic sözleşmeleri uygulanır. Her kritik kayıtta benzersiz ID, timestamp ve uygun correlation_id. FK etkin, WAL, transaction, schema version doğrulaması.
| Tablo | Temel alanlar ve ilişkiler |
|---|---|
| conversations | id, created_at, status |
| messages | id, conversation_id FK, role, content, parent_message_id, correlation_id |
| context_snapshots | id, conversation_id FK, source_message_id FK, schema_version, payload, hash, token_count |
| intent_predictions | id, snapshot_id FK, label, score, features, taxonomy_version |
| candidate_queries | id, prediction_id FK, label, intent, source, generation_version |
| ranking_results | id, candidate_id FK, score, rank, features, state_version |
| prompt_templates | id, version, body, hash |
| expanded_prompts | id, candidate_id FK, snapshot_id FK, template_id FK, hash, content, token_count |
| model_runs | id, message_id FK, expanded_prompt_id nullable FK, checksum, config_id FK, params, tokens, latency, peak_memory |
| behavior_events | id, candidate_id nullable FK, event_type, timestamp, consent, payload |
| feedback_events | id, behavior_event_id FK, rating |
| audit_logs | id, correlation_id, event_type, redacted_payload |
| schema_versions | version, applied_at, checksum |
| config_snapshots | id, hash, redacted_config |
 
F02: indeksler, FK silme politikası, transaction, rollback ve şema testleri. F08: ranking istatistiklerini izinli olaylardan yeniden hesapla veya audit ile materialize et; reset geri alınabilir olmalı. Kullanıcı silme/export ve audit minimizasyonu birlikte tasarlanır; tombstone içeriği saklamak için bahane değildir. Veri veya log commit edilmez.

## F02–F08 implementasyonu
Gerçek şema: `memory/migrations/001.sql`. turns idempotency/correlation kökü, model run ve adaylar FK ile bağlı. Version/checksum, WAL, foreign_keys, secure_delete, parametreli SQL. Öğrenme conversation/consent/epoch bazlıdır. Windows ACL, backup/restore, disk bütçesi ve migration recovery PC kabulünde doğrulanmalıdır.
