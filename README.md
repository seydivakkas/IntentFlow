# IntentFlow

IntentFlow — An offline, adaptive, context-aware predictive query engine for small language models. Predicts user intent, generates follow-up queries, expands prompts, and learns from user behavior.

**Akademik sistem adı:** ACPQE-2B — Offline Adaptive Context-Aware Predictive Query Engine for Small Language Models.

**Tek problem:** Kullanıcıların sürekli yeni ve kapsamlı promptlar yazması. Ürün, bir yanıt sonrasında üç takip önerisi üretir; seçilen öneriyi genişletir ve yerel modelde çalıştırır.

## Sabit kapsam
Qwen3.5-2B, Python + FastAPI, SQLite, Streamlit; tamamen yerel çalışma, ücretli API ve fine-tuning yok. Altı çekirdek modül. Başarılı turda tam üç öneri. Diğer projelere bağımlılık yok.

## Başlangıç
F00 PR #2 merge edildi. F01 yerel model altyapısı önerildi; gerçek model kabulü henüz yapılmadı. [Kurulum ve kabul](docs/F01-LOCAL-RUN.md).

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
