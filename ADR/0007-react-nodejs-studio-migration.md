# ADR 0007 — React + Node.js (TypeScript) Tam Yığın Geçişi ve 3D Web Deneyimi

## Durum
Önerildi — Repo sahibi talebi doğrultusunda (`feature/f09-studio-ui`) uygulandı; `CONSTRAINTS.md` v1.0 normatif kapsam belgesi sessizce değiştirilmedi ve mevcut Python/FastAPI/Streamlit v1.0 kabul artefaktları (`backend/`, `acpqe/`, `llm/`, `memory/`, `tests/`) korunmaya devam eder.

## Bağlam
Repo sahibi, Streamlit arayüzünün her etkileşimde tam sayfa yeniden çalıştırması (rerun) nedeniyle çok yavaş olduğunu belirterek tüm sistemin **React + Node.js** yığınına dönüştürülmesini ve **Three.js / React Three Fiber** tabanlı etkileşimli 3D görselleştirme bileşenleri eklenmesini talep etti.

## Karar
1. **Node.js + TypeScript Backend (`server/`)**:
   - Fastify v5 + Zod + Node.js yerleşik `node:sqlite` (`DatabaseSync`) ile tüm 18 `/v1/*` API uç noktası ve 6 çekirdek ACPQE modülü (`M01`–`M06`) birebir sözleşme uyumuyla Node.js'e taşındı.
   - Mevcut SQLite veritabanı (`local_data/intentflow.sqlite3`) ve şema migrasyonu (`memory/migrations/001.sql`, WAL modu, foreign keys, `prompt_templates` SHA-256 hash doğrulaması) doğrudan paylaşılır; eski konuşmalar ve ayarlar sıfır veri kaybıyla okunur/yazılır.
   - Loopback-only (`127.0.0.1`) güvenlik sınırı, `x-intentflow-client: local` başlık doğrulaması, 256 KiB istek gövde sınırı, `Cache-Control: no-store`, CSP başlığı ve çalışma zamanı dış ağ engelleyici (`server/src/offline.ts`) korunur.
   - Yerel Ollama (`127.0.0.1:11434`) adaptörü ve `models/**/*.gguf` tarayıcısı %100 gerçek veriyle çalışır; sahte/demo yanıt üretilmez.
2. **React + TypeScript + Vite + React Three Fiber Frontend (`web/`)**:
   - Tüm 8 Studio sayfası (`P01`–`P08`), Canlı Boru Hattı (Live Inspector), Hızlı Komut Paleti (`Ctrl+K`), 4 Context Engineering özelliği, v3 öneri görünümleri (`Geniş`/`Kompakt`/`Gizle`), strateji/format seçimi ve canlı ayar yönetimi sıfır sayfa yenilemeli SPA olarak geliştirildi.
   - **3D Web Deneyimi (`web/src/components/three/`)**: Gerçek backend verisiyle beslenen etkileşimli 3D bileşenler (`PipelineCore3D` ve `ContextTopology3D`) eklendi. `<Suspense>` yükleme göstergesi, WebGL algılama + ErrorBoundary 2D SVG yedek görünümü, kaydırmayı engellemeyen `OrbitControls` (`enableZoom={false}`), mobil/masaüstü DPR sınırı ve tek tıkla 3D kapatma anahtarı zorunlu tutuldu.
   - Çalışma zamanında sıfır dış ağ/CDN varlığı kullanılır; tüm JS/CSS/ikon/3D varlıkları Vite ile yerel olarak paketlenir ve Node.js sunucusu tarafından doğrudan `http://127.0.0.1:3001` üzerinden sunulabilir.
3. **Geriye Dönük Uyumluluk ve Kapsam Korunumu**:
   - `CONSTRAINTS.md` değiştirilmedi; F01–F12 Python testleri (`pytest`) dokunulmadan çalışmaya devam eder.
   - Resmi v1.0 kapsam değişikliği için sahip onayı ve sürüm artışı gerekir.

## Sonuçlar
- Sayfa geçişleri, filtreleme, sekme değişimi, kart sabitleme ve ayar düzenleme Streamlit rerun gecikmesi olmadan anlık (<16ms UI) gerçekleşir.
- Hem Node.js/Vitest testleri hem mevcut Python/pytest testleri bağımsız olarak doğrulanabilir.
