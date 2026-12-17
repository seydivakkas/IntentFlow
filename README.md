# IntentFlow

![License](https://img.shields.io/badge/license-All%20Rights%20Reserved-red?style=flat-square)

IntentFlow — An offline, adaptive, context-aware predictive query engine for small language models. Predicts user intent, generates follow-up queries, expands prompts, and learns from user behavior.

**Akademik sistem adı:** ACPQE-2B — Offline Adaptive Context-Aware Predictive Query Engine for Small Language Models.

**Tek problem:** Kullanıcıların sürekli yeni ve kapsamlı promptlar yazması. Ürün, bir yanıt sonrasında üç takip önerisi üretir; seçilen öneriyi genişletir ve yerel modelde çalıştırır.

### Canlı Demo Önizlemesi (`P01`–`P08`)

> **Bilgilendirme:** AR-GE SÜRECİ DEVAM EDİYOR.. GÖRSELLER BİR ÖNCEKİ SÜRÜME AİT OLABİLİR.

![IntentFlow Studio Canlı Demo](docs/presentation/images/intentflow_demo.gif)

## Sabit kapsam
Qwen3.5-2B, Python + FastAPI, SQLite, Streamlit; tamamen yerel çalışma, ücretli API ve fine-tuning yok. Altı çekirdek modül. Başarılı turda tam üç öneri. Diğer projelere bağımlılık yok.

> **Studio & Genişletilmiş Mimari Notu:** v1.0 Python/FastAPI/Streamlit çekirdeği korunarak ADR 0005–0008 kapsamında React 19 + Node.js (Fastify + `node:sqlite`) Studio arayüzü, yerel Ollama bağdaştırıcısı, 24 niyet kategorisi, 1–5 takip kartı, 4 bağlam topolojisi, adaptif sıkıştırma ve sınırlı yerel araç çağırma desteği geliştirilmiştir.

## Başlangıç
F00 kapsamı ve F01 runtime/Windows otomasyonu korundu. F02–F09 yerel sohbet dikey dilimi, F10–F12 doğrulama/yayın hazırlığı eklendi. Gerçek model, Windows ve UI kabulü henüz yapılmadı. [PC ajanı kurulum ve kabul kılavuzu](docs/PC-AGENT-ACCEPTANCE.md) · [F01](docs/F01-LOCAL-RUN.md) · [F12 release gate](docs/F12-RELEASE-GATE.md) · [Yerel Araç Çağırma Rehberi](docs/TOOL-CALLING.md).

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

---

## Mimari Diyagramlar, Kapsamlı Rehber (`.docx`) ve Canlı Studio Görselleri

> **Bilgilendirme:** AR-GE SÜRECİ DEVAM EDİYOR.. GÖRSELLER BİR ÖNCEKİ SÜRÜME AİT OLABİLİR.

### Kapsamlı Mimari ve Tasarım Rehberi (Word Belgesi)
- **Dosya:** [`IntentFlow_Kapsamli_Mimari_ve_Tasarim_Rehberi.docx`](docs/presentation/IntentFlow_Kapsamli_Mimari_ve_Tasarim_Rehberi.docx) (`6.3 MB` · `7.343` kelime · `12` bölüm · `20` gömülü görsel · `31` sabit genişlikli tablo · `ÖZEL LİSANS — TÜM HAKLAR SAKLIDIR`)
- **İçerik Özeti (12 Bölüm):**
  1. **Bölüm 0–1:** Yönetici özeti, çift yığınlı mimari (`Python v1.0` + `Node.js/React 19 Studio`), 6 çekirdek modül (`M01–M06`), 8 adımlı döngü, loopback güvenlik sınırı ve ADR 0008 yerel araç çağırma.
  2. **Bölüm 2:** `Dengeli`, `Akademik` ve `Uygulamalı` profillerinin `M03`/`M04` üzerindeki kod seviyesinde etki haritası.
  3. **Bölüm 3:** Bağlam dönüşümü (`ContextSnapshot`) ve 24 kapalı niyet kategorili hibrit (`LLM + sezgisel fallback`) `M02` akışı.
  4. **Bölüm 4:** Öneri ve sıralama laboratuvarında 4 sinyal (bağlam uygunluğu `%30`, niyet uygunluğu `%25`, öğrenilmiş tercih `%35`, yenilik `%10`) ve küçük yerel modelde neden en uygun yaklaşım olduğu.
  5. **Bölüm 5:** Token sınır hiyerarşisi ve 4 şeritli adaptif bütçe tahsisi (`auto_shift` vs `manual`).
  6. **Bölüm 6:** Davranışsal bellek (`M06`: rıza, epoch, Laplace yumuşatma) ve yerel öğrenmeyi süreklilikleştirme stratejileri.
  7. **Bölüm 7–8:** 4 bağlam topolojisi (`sliding_window`, `anchor_recent`, `semantic_weighted`, `hierarchical_tree`), 3 adaptif sıkıştırma düzeyi (`none`, `extractive`, `abstractive`) ve Context Fidelity Guard.
  8. **Bölüm 9:** Canlı `model_runs` telemetrisine dayalı LLM gecikme kök neden teşhisi ve 8 katmanlı mühendislik çözüm planı.
  9. **Bölüm 10:** 1–5 takip kartı seçim sonrası 5 ek akış ve seçme/sabitleme/kaldırma/düzenleme aksiyonlarının ideal etkileri.
  10. **Bölüm 11–12:** `P01`–`P08` sayfa sayfa canlı ekran tanıtımı, sayfa bazlı geliştirme önerileri, v1.0 → v2.0 öncelikli iyileştirme matrisi, ADR 0001–0008 özeti ve özel lisans bildirimi.

### 1. Özel Mimari Diyagramlar (`10` adet PNG)

#### Şekil 1 · Sistem Mimarisi, Güvenlik Sınırı ve 8 Adımlı Çekirdek Döngü
İstemci (`React 19 Studio SPA` / `Streamlit v1.0`), orkestrasyon (`Fastify v5` / `FastAPI`), 6 çekirdek modül (`M01–M06`), SQLite WAL katmanı (`15` tablo: `14` alan tablosu + `schema_versions`), yerel model çalışma zamanı (`GGUF` + `Ollama 127.0.0.1:11434`) ve ADR 0008 sınırlı yerel araçların tamamı yalnızca `127.0.0.1` loopback sınırı içinde çalışır; dış ağ çağrıları çalışma zamanında engellenir.

![Sistem Mimarisi](docs/presentation/images/fig01_architecture.png)

#### Şekil 2 · Dengeli, Akademik ve Uygulamalı Profiller
Seçilen öneri profili (`Dengeli`, `Akademik`, `Uygulamalı`), hem `M03` aday üretimindeki sistem yönlendirme ipuçlarını hem de `M04` sıralama motorundaki niyet katsayılarını dinamik olarak değiştirir.

![Profiller](docs/presentation/images/fig02_profiles.png)

#### Şekil 3 · Bağlam Dönüşümü ve 24 Kategorili Hibrit Niyet Tahmini (`M01` / `M02`)
Ham sohbet geçmişi `ContextSnapshot` yapısına dönüştürülür; ardından yerel LLM sınıflandırıcısı ile `24` kapalı niyet kategorisi üzerinde tahmin yapılır, güven eşiği (`intent_threshold = 0.60`) altında veya şema hatasında sezgisel yedek (`heuristicIntent`) devreye girer.

![Bağlam ve Niyet Boru Hattı](docs/presentation/images/fig03_context_intent_pipeline.png)

#### Şekil 4 · 4 Bileşenli Öneri ve Sıralama Laboratuvarı (`M03` / `M04`)
Üretilen 1–5 aday soru; **Bağlam Uygunluğu (`%30`)**, **Niyet Uygunluğu (`%25`)**, **Öğrenilmiş Tercih (`%35`)** ve **Yenilik (`%10`)** bileşenleriyle `rank.v1` formülü üzerinden deterministik biçimde skorlanıp sıralanır.

![Öneri ve Sıralama Laboratuvarı](docs/presentation/images/fig04_ranking_lab.png)

#### Şekil 5 · Token Bütçe Hiyerarşisi ve 4 Şeritli Adaptif Tahsis (`N_CTX = 4096`)
`auto_shift` modunda algılanan niyete göre (`summarize`, `verify/security`, `clarify`, `debug`, `compare`, `code_example` vb.) toplam bağlam penceresi **Sistem & Sadakat**, **Sohbet Bağlamı**, **Prompt Genişletme** ve **Yanıt Rezervi** şeritleri arasında dinamik paylaştırılır.

![4 Şeritli Adaptif Bütçe](docs/presentation/images/fig05_budget_4lane.png)

#### Şekil 6 · Davranışsal Bellek (`M06`) ve Sürekli Yerel Öğrenme
Açık kullanıcı rızası (`consent`) ile kaydedilen tıklama ve `Uygun / Uygun değil` tepkileri epoch izolasyonu ve Laplace yumuşatma (`s = 4`, `min_observations = 3`) kullanılarak sonraki turlardaki sıralama tercihini günceller.

![Davranışsal Bellek](docs/presentation/images/fig06_behavioral_learning.png)

#### Şekil 7 · 4 Bağlam Topolojisi (`Context Strategy Manager`)
`sliding_window`, `anchor_recent`, `semantic_weighted` ve `hierarchical_tree` stratejilerinin 10 turluk bir sohbette ve sabitlenmiş (`Pin`) mesaj varlığında hangi turları ham tutup hangilerini elediğini veya özet düğümüne katladığını gösterir.

![Bağlam Topolojileri](docs/presentation/images/fig07_context_topologies.png)

#### Şekil 8 · Adaptif Sıkıştırma ve Context Fidelity Guard
`none`, `extractive` ve `abstractive` sıkıştırma düzeyleri ile formül (`$...$`), kod bloğu (`` `...` ``) ve sabitlenen mesajları koruyan kayıpsız kilitler; bağlam dışına düşen terimler için tek tıkla **Sadakat Kalkanı (`+Ekle`)** geri enjeksiyonu sunar.

![Adaptif Sıkıştırma ve Fidelity Guard](docs/presentation/images/fig08_compression_fidelity.png)

#### Şekil 9 · LLM Yanıt Gecikmesi Teşhisi ve 8 Katmanlı Çözüm Mimarisi
Mevcut senkron bloklayıcı akışın (`answer` + `M02` + `M03`) canlı ölçülen gecikmeleri ile hedef mimarideki SSE streaming, ayrıştırılmış M02/M03, GPU katman aktarımı (`N_GPU_LAYERS`) ve prefix KV-cache optimizasyonlarını karşılaştırır.

![Gecikme Teşhisi ve 8 Katmanlı Çözüm](docs/presentation/images/fig09_latency_engineering.png)

#### Şekil 10 · 1–5 Takip Kartı Düzenleme Aksiyonları ve Ek Akışlar
Kart seçme, sabitleme, kaldırma, düzenleme, beğenme/beğenmeme ve önizleme aksiyonlarının davranışsal bellek üzerindeki sinyal etkilerini ve seçim sonrası eklenebilecek akışları özetler.

![Takip Kartı Aksiyonları](docs/presentation/images/fig10_followup_actions.png)

---

### 2. Canlı Studio Ekran Görüntüleri (`P01`–`P08`)

#### Studio Genel Görünüm ve `P01` · Akıllı Sohbet & Canlı Boru Hattı
Genişleyen mesaj alanı, sağda sekmeli **Canlı Boru Hattı (Inspector)** çekmecesi, altta 1–5 takip kartı şeridi, sesli yazma/okuma ve `+` ekleme menüsü (`Görsel ekle`, `Görüntü oluşturma`, `Dosya / Metin ekle`).

![Canlı Studio Genel Görünüm](docs/presentation/images/live_studio_p01.png)
![P01 Akıllı Sohbet](docs/presentation/images/studio_p01_chat.png)
![P01 Takip Önerileri Şeridi](docs/presentation/images/studio_p01_suggestions.png)

#### `P02` · Bağlam ve Niyet Analizi (`M01` / `M02`)
Seçilen bağlam topolojisi, `Context Snapshot`, 4 şeritli bütçe çubuğu, `Context Fidelity Guard` skoru ve mesaj bazlı dahil edilme/elenme denetim tablosu.

![P02 Bağlam ve Niyet Analizi](docs/presentation/images/studio_p02_context.png)

#### `P03` · Öneri ve Sıralama Laboratuvarı (`M03` / `M04`)
Üretilen aday soruların bağlam, niyet, öğrenme ve yenilik alt skorlarının çubuk dağılımı ve ağırlık etkisi incelemesi.

![P03 Öneri ve Sıralama Laboratuvarı](docs/presentation/images/studio_p03_suggestions_lab.png)

#### `P04` · Prompt Genişletme Laboratuvarı (`M05`)
Seçilen önerinin `GÖREV / BAĞLAM / NİYET / ÇIKTI / KISITLAR & SADAKAT KALKANI` bloklarına ayrılmış deterministik `expand.v1` çıktısı ve token/hash denetimi.

![P04 Prompt Genişletme Laboratuvarı](docs/presentation/images/studio_p04_prompt_lab.png)

#### `P05` · Davranışsal Bellek (`M06`)
Aktif öğrenme dönemi (`epoch`), rıza durumu ve 24 niyet kategorisi üzerindeki gösterim/tıklama/beğeni istatistikleri.

![P05 Davranışsal Bellek](docs/presentation/images/studio_p05_memory.png)

#### `P06` · Sistem ve Performans
Canlı çalışma zamanı metrikleri (`P95` gecikme, ortalama `token/sn`, bellek kullanımı, engellenen dış ağ denemesi sayısı ve model çalıştırma kayıtları).

![P06 Sistem ve Performans](docs/presentation/images/studio_p06_system.png)

#### `P07` · Yerel Model Yöneticisi
Yerel Ollama (`127.0.0.1:11434`) ve diskteki `.gguf` modellerini listeleme, aktif modeli değiştirme ve donanım profilini uygulama ekranı.

![P07 Yerel Model Yöneticisi](docs/presentation/images/studio_p07_models.png)

#### `P08` · Gelişmiş Ayarlar
Çıkarım parametreleri (`Temperature`, `Top-P`, `Seed`, `N_GPU_LAYERS`, ADR 0008 yerel araç çağırma), bağlam/bütçe, sıralama ağırlıkları, öğrenme ve erişilebilirlik ayarları.

![P08 Gelişmiş Ayarlar](docs/presentation/images/studio_p08_settings.png)

---

## Lisans

**ÖZEL LİSANS — TÜM HAKLAR SAKLIDIR**  
Telif Hakkı (c) 2026 Seydi Eryılmaz ([@seydivakkas](https://github.com/seydivakkas))

Bu yazılım ve ilgili tüm görseller/dokümanlar yalnızca GitHub üzerinde görüntüleme ve kişisel öğrenim amacıyla paylaşılmıştır. Yazarın açık yazılı izni olmaksızın kopyalanamaz, çoğaltılamaz, dağıtılamaz, ticari veya ticari olmayan projelerde kullanılamaz, değiştirilemez veya alt lisanslanamaz.

*Predict. Expand. Execute. Adapt.*
