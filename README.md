# IntentFlow

IntentFlow — An offline, adaptive, context-aware predictive query engine for small language models. Predicts user intent, generates follow-up queries, expands prompts, and learns from user behavior.

**Akademik sistem adı:** ACPQE-2B — Offline Adaptive Context-Aware Predictive Query Engine for Small Language Models. Tarihsel akademik ad korunur; çalışan model Qwen3.5-4B’dir ([ADR 0005](ADR/0005-qwen35-4b.md)).

**Tek problem:** Kullanıcıların sürekli yeni ve kapsamlı promptlar yazması. Ürün, bir yanıt sonrasında üç takip önerisi üretir; seçilen öneriyi genişletir ve yerel modelde çalıştırır.

## Sabit kapsam
Qwen3.5-4B, Python + FastAPI, SQLite, Streamlit; tamamen yerel çalışma, ücretli API ve fine-tuning yok. Altı çekirdek modül. Başarılı turda tam üç öneri. Diğer projelere bağımlılık yok.

## Başlangıç
F00 kapsamı ve F01 runtime/Windows otomasyonu korundu. F02–F09 yerel sohbet dikey dilimi, F10–F12 doğrulama/yayın hazırlığı eklendi. Gerçek model, Windows ve UI kabulü henüz yapılmadı. [PC ajanı kurulum ve kabul kılavuzu](docs/PC-AGENT-ACCEPTANCE.md) · [F01](docs/F01-LOCAL-RUN.md) · [F12 release gate](docs/F12-RELEASE-GATE.md).

- [Bağlayıcı kapsam](CONSTRAINTS.md)
- [Ajan talimatları](AGENTS.md)
- [Yol haritası](ROADMAP.md)
- [Durum ve kabul kanıtları](STATUS.md)
- [Mimari](ARCHITECTURE.md)
- [Veri şeması](DATA_SCHEMA.md)
- [Prompt şablonları](PROMPT_TEMPLATES.md)
- [Güvenlik](SECURITY.md)
- [Test planı](TEST_PLAN.md)
- [Operasyon](OPERATIONS.md)
- [Model kartı](MODEL_CARD.md)

*Predict. Expand. Execute. Adapt.*
