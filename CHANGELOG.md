# Changelog

## Unreleased — F09 Studio Streamlit UI
- `docs/design/IntentFlow_Studio.html` tasarım prototipine dayalı 8 sayfalı yerel Streamlit Studio arayüzü (Gece/Gündüz/Sistem tema, sol menü, `/v1` API bağlantılı görünüm sayfaları, XSS/Markdown kaçışı ve birim testleri).
- v2 UX iyileştirmeleri: P01 Canlı Inspector çekmecesi (Bağlam/Skor/Prompt), niyet renk rozetleri, kompakt `Yerel Mod` popover'ı + toast bildirimleri, P04 Yapılandırılmış/Ham prompt görünümü, P06/P08 yığılmış bütçe çubuğu ve `docs/design/IntentFlow_Studio_v2.html` prototipi.
- v3 Studio özellikleri: canlı `GET /v1/conversations/{cid}/suggestions/{sid}/preview` (M05 önizleme) ve `POST /v1/conversations/{cid}/turns/{tid}/suggestions/refresh` (sabitlenen kartları koruyarak yerel LLM ile yenileme), `suggestion_style` (`Dengeli`/`Akademik`/`Uygulamalı`) ve `output_format` kalıcı ayarları, P01 3 görünüm modu (`Geniş`/`Kompakt`/`Gizle`), `#1 En uygun` vurgusu, dinamik gerekçe + 4 renkli skor katkı çubuğu (sparkbar), satır içi `Düzenle`/`Sabitle`/`Önizle`/`Kaldır`, kenar çubuğu `Hızlı komut` penceresi + canlı durum rozetleri ve `docs/design/IntentFlow_Studio_v3.html` referansı.
- Context Engineering (v4 Studio) özellikleri: 4 bağlam topolojisi (`sliding_window`, `anchor_recent`, `semantic_weighted`, `hierarchical_tree`), mesaj bazlı kalıcı çıpa/sabitleme (`POST /v1/conversations/{cid}/messages/{mid}/pin`) ve denetim tablosu (`GET /v1/conversations/{cid}/context/analysis`); 3 düzey adaptif sıkıştırma (`none`/`extractive`/`abstractive`) + eşik tetikleme + 3 kayıpsız koruma kilidi (`lock_formulas`, `lock_code`, `lock_pinned`); Context Fidelity Guard (canlı formül/karmaşıklık/kod/kısıt çıkarımı, `POST /v1/conversations/{cid}/fidelity/inject` `+Ekle` ve M05 `KISITLAR & SADAKAT KALKANI` bloğu); 4 şeritli Adaptive Budget Allocation (`auto_shift`/`manual`) + P01/P02/P04/P08 entegrasyonu ve SQLite kalıcılığı.
- Dinamik yapılandırma, yerel Ollama adaptörü ve 24 niyet taksonomisi ADR 0005 / ADR 0006 ile belgelendi; gerçek Qwen3.5-2B/Windows kabulü bekliyor.

## Unreleased — F02–F12 integrated development candidate
- F01 #4/#5 dosyaları main'deki eksiklikten geri taşındı.
- ADR 0004 ile gerçek cihaz kabulü PC'ye ertelendi; release kapıları korunuyor.
- SQLite, altı modül, FastAPI, Streamlit, tek tıklama, yerel öğrenme.
- App wheel hazırlama, gerçek E2E runner, başlangıç benchmark ve release handoff.
- Yeni kod testleri henüz çalıştırılmadı; v1.0 yayınlanmadı.

## Unreleased — F01.10 Windows kabul otomasyonu
- Explicit Prepare ve offline Accept, CPU/CUDA ayrı bundle, SHA-256 model/source/wheel kayıtları ve hash kilitli yerel wheel kurulumu.
- Yerel kabul raporu; manuel native ağ/offload/yanıt/lisans incelemesi zorunlu.
- 7 yeni wheel evidence testi geçti. PowerShell/Windows/CUDA gerçek çalıştırması bekliyor; F02 bloke.

## Unreleased — F01 teknik denetim
- Python loopback guard, Windows path, manifest değişimi ve tokenizer kontrolleri sertleştirildi.
- Smoke gate, memory sample counters ve Windows wheel provenance kılavuzu eklendi.
- Linux ortamında 11/11 altyapı testi geçti; eksik model smoke negatif testi beklendiği gibi exit 1. Gerçek kabul bekliyor.

## Unreleased — F01 önerisi
- Sabit Qwen3.5-2B GGUF manifesti, local runtime, token budget, offline Python guard ve ölçüm altyapısı.
- Yerel smoke CLI, örnek config ve izole testler.
- Gerçek model ve cihaz kabulü bekliyor; F02 başlanmadı.

## F00
- Repo adı IntentFlow; akademik ad ACPQE-2B.
- Kapsam ve ajan sözleşmesi, F00–F12 planları; PR #2 merge edildi.
