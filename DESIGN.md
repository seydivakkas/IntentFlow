# DESIGN.md — Kullanıcı Dostu, Erişilebilir ve Anti-Slop Arayüz Kuralları

## 1. Tasarım Amacı ve Temel İlke
- Bu arayüz süslü bir vitrin değil, uzun süre göz yormadan okunabilen sade bir çalışma/sohbet aracıdır.
- Görsel gürültüyü azalt, hiyerarşiyi netleştir, her elemanın ekranda durması için işlevsel bir gerekçesi olsun.
- Varsayılan tasarım dili referansı olarak `VoltAgent/awesome-design-md` içindeki temiz, içerik odaklı sistemlerin (Linear, Claude, Notion çizgisi) sadeliğini esas al; gereksiz dekorasyon ekleme.

## 2. Zorunlu GitHub Kütüphane ve Skill Kullanımı
Arayüz bileşenlerini sıfırdan `<div>` yığınlarıyla yazma; aşağıdaki açık kaynak ekosistemleri önceliklendir:

- **Erişilebilir Temel Bileşenler:** `shadcn/ui` ve `radix-ui/primitives` kullan (buton, dialog, dropdown, switch, tooltip, tabs). Özel klavye odağı (focus trap) veya manuel ARIA mantığı yazma.
- **Sohbet (Chat) Arayüzü:** Proje React/Next.js ise sohbet akışı ve mesaj blokları için `assistant-ui/assistant-ui` veya `ibelick/prompt-kit` desenlerini/bileşenlerini temel al.
- **Tasarım Kalitesi ve Denetim Skill'leri:**
  - Yeni ekran veya revizyon yaparken `miqdadbadjuber/anti-slop` (40 kural + PASS/FAIL teslim kapısı) ve `ibelick/ui-skills` (`baseline-ui`) standartlarına uy.
  - Mevcut arayüzü iyileştirirken `pbakaus/impeccable` (`/impeccable critique` ve `/impeccable audit`) ile erişilebilirlik ve hiyerarşi taraması yap.
  - Kontrast, odak halkası, hareket azaltma ve mobil kırılmalar için `Nutlope/hallmark` alt sınır (Floor) kurallarını geçmeden işi bitmiş sayma.
  - Sektör/bileşen anti-pattern kontrollerinde `nextlevelbuilder/ui-ux-pro-max-skill` kurallarını (renge tek başına anlam yüklememe, metin kırılması, dar ekranda taşmama) gözet.

## 3. Sohbet (Chat) Arayüzü Okunabilirlik Kuralları (Kritik)
Kullanıcı ile karşı tarafın mesajları ilk bakışta karışmamalıdır:

- **Yön ve Hizalama:**
  - Kullanıcı (ben) mesajları: **sağa yaslı**, belirgin arka plan dolgulu balon (maksimum genişlik `%75`).
  - Karşı taraf / asistan mesajları: **sola yaslı**, nötr yüzey renginde (veya ince kenarlıklı kart), maksimum satır uzunluğu `65ch–72ch`.
  - İki tarafın mesajı ASLA aynı hizada ve aynı arka plan renginde olamaz.
- **Konuşmacı Ayrımı (Renk Körlüğü Dostu):**
  - Ayrımı yalnızca renge bağlama: hizalama + arka plan tonu + isteğe bağlı kısa gönderici etiketi (`Sen` / `Asistan`) veya avatar birlikte çalışsın.
- **Boşluk ve Ritim:**
  - Farklı göndericilerin mesajları arasında en az `16px–20px` boşluk; aynı göndericinin ardışık mesajları arasında `6px–8px` boşluk bırak.
  - Mesaj balonlarının iç dolgusu (padding) en az `12px 16px` olsun; metin kenarlara yapışmasın.
- **Mesaj Yazma Alanı (Composer):**
  - Ekranın altında sabit, net kenarlıklı ve yüksek kontrastlı olsun. Gönder butonu yalnızca ikon değil, erişilebilir etikete (`aria-label="Mesajı gönder"`) sahip olsun.

## 4. Renk Token'ları ve Kontrast Disiplini
En fazla 5–6 semantik token kullan; kafandan ekstra hex kodu uydurma.

| Rol | Açık Tema (Light) | Koyu Tema (Dark) | Kullanım |
|---|---|---|---|
| `--bg-canvas` | `#F8FAFC` | `#0F172A` | Ana sayfa zemini |
| `--bg-surface` | `#FFFFFF` | `#1E293B` | Kartlar, sol/asistan mesajı, giriş alanı |
| `--bg-user-msg` | `#1D4ED8` | `#2563EB` | Sağ/kullanıcı mesaj balonu |
| `--text-primary` | `#0F172A` | `#F8FAFC` | Ana metin (en az 7:1 kontrast) |
| `--text-secondary` | `#475569` | `#CBD5E1` | Tarih, yardımcı metin (en az 4.5:1 kontrast) |
| `--text-on-user` | `#FFFFFF` | `#FFFFFF` | Kullanıcı mesaj balonu içi metin |
| `--border-subtle` | `#CBD5E1` | `#334155` | Ayırıcılar ve input kenarlıkları |
| `--focus-ring` | `#2563EB` | `#60A5FA` | Klavye odak halkası (`2px solid`, `2px offset`) |

- **Kontrast Alt Sınırı:** Normal metin en az **WCAG AA (4.5:1)**, temel sohbet metni tercihen **WCAG AAA (7:1)** olmalıdır. Renkli veya gri zemin üzerine düşük kontrastlı gri metin koyma.

## 5. Tipografi ve Okunabilirlik
- **Yazı Tipi:** Sistem okunabilirliği yüksek, harf ayrımı net bir sans-serif kullan (`Plus Jakarta Sans`, `IBM Plex Sans`, `Atkinson Hyperlegible` veya sistem font yığını). Tüm sayfa için tek tip klişe `Inter` zorlaması yapma.
- **Ölçek:** Gövde metni varsayılan `16px`, satır yüksekliği (`line-height`) en az `1.55`. `12px` altı metin kullanma.
- **Ölçeklenebilirlik:** Tüm yazı boyutlarını `rem` ile tanımla; kullanıcı yazı boyutunu `%200` büyüttüğünde yatay kaydırma veya metin kesilmesi oluşmasın.

## 6. Pratik Erişilebilirlik Ayarları (Abartısız ve İşlevsel)
Arayüzü karmaşık kurumsal menülere boğmadan yalnızca gerçekten kullanılan kontrolleri sun:

1. **Tek Panelde 4 Net Ayar:**
   - **Yazı Boyutu:** Normal (`100%`) / Büyük (`115%`) / Çok Büyük (`130%`) — root `font-size` üzerinden.
   - **Yüksek Kontrast Modu:** Tüm kenarlıkları kalınlaştır (`2px`), yüzey-metin kontrastını AAA seviyesine çek (`data-contrast="high"`).
   - **Tema:** Açık / Koyu / Sistem.
   - **Hareketi Azalt:** `prefers-reduced-motion: reduce` otomatik algılansın ve manuel kapatma seçeneği olsun.
2. **Klavye ve Semantik HTML:**
   - Tüm etkileşimli elemanlarda görünür `:focus-visible` halkası bulunsun (`outline: none` yasak).
   - Her form alanının görünür `<label>` etiketi olsun; sadece `placeholder` ile etiketleme yapma.
   - Başlık hiyerarşisini (`h1 -> h2 -> h3`) atlamadan kur; ana içerik için `<main>`, mesaj akışı için `role="log"` ve `aria-live="polite"` kullan.
   - Buton metinleri eylemi söylesin ("Gönder", "Ayarları Kaydet"); belirsiz "Tamam/Submit" kullanma.

## 7. Kesin Anti-AI-Slop Yasakları (BANNED)
- Mor-pembe / neon "AI gradyanları" ve cam efekti (`glassmorphism`) yasak.
- Kart içinde kart içinde kart (iç içe kutu yığını) yasak.
- Her başlığın üstüne yuvarlak/kare süs ikonu koyma.
- Gereksiz parıltı (glow), sürekli zıplayan/sallanan animasyonlar yasak.
- Ekranı kaplayan dev kahraman (hero) banner'ları veya kullanıcının istemediği ekstra widget/panel şişirmesi yasak.
- İki yan yana dolu (primary) buton koyma; bir ekranda/bölümde tek bir birincil eylem vurgusu olsun.

## 8. Teslim Öncesi Kontrol Kapısı (Delivery Gate)
UI değişikliği bitti demeden önce şu 5 maddeyi doğrula ve kısaca raporla:
1. Kullanıcı ve karşı taraf mesajları hem hizalama hem renk hem etiket olarak ilk bakışta ayrılıyor mu?
2. `375px` mobil ve `1280px` masaüstü genişliklerinde taşma veya kırılma var mı?
3. Tüm metinler ve butonlar en az WCAG AA (4.5:1) kontrastını sağlıyor mu?
4. Sadece `Tab` / `Shift+Tab` / `Enter` ile sohbet gönderme ve erişilebilirlik ayarlarına ulaşılabiliyor mu?
5. Bölüm 7'deki yasaklardan herhangi biri ihlal edildi mi?
