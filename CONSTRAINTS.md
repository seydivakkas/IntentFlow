# ACPQE-2B — Proje Sınırlarını Çizen ve Sabitleyen Bağlayıcı Kural Seti  
**Sürüm:** v1.1 Kapsam Revizyonu (yalnız model; [ADR 0005](ADR/0005-qwen35-4b.md))
**Amaç:** Yerel çalışan 4B ölçekli bir dil modeli üzerinde, kullanıcının sonraki muhtemel sorgularını tahmin eden ve kapsamlı prompt üreten sistemin kapsamını çizmek, sınırlandırmak ve değiştirmeye karşı sabitlemek.

Aşağıdaki kurallar, `CONSTRAINTS.md`, `SCOPE_FREEZE.md` veya eşdeğer bir bağlayıcı kapsam belgesi olarak doğrudan kullanılabilir.

---

## 0. Yorum, Bağlayıcılık ve Kapsam Filtresi

**Kural işaretleri:**

- **[Z]** ZORUNLUDUR. İhlal, kapsam kırılması veya kabul edilemez risk sayılır.
- **[Y]** YASAKTIR. Hiçbir koşulda uygulanamaz.
- **[Ö]** ÖNERİLİR. İyi pratiktir; kapsamı zayıflatmadığı sürece tavsiye edilir.
- **[D]** DEĞİŞİM KONTROLÜ OLMAKSIZIN YAPILAMAZ. Yalnızca resmî değişiklik kaydı ve sürüm artışıyla mümkün olabilir.

### 0.1. Genel Bağlayıcılık Kuralları

1. **[Z]** İşbu kural seti, ACPQE-2B projesinin v1.0 kapsamını belirleyen ana sınır belgesidir.
2. **[Z]** Bu belgede açıkça belirtilmeyen her özellik, modül, servis, veri kaynağı veya davranış kapsam dışıdır.
3. **[Z]** Projenin tek problemi şudur: **Kullanıcıların yapay zekâ ile çalışırken sürekli yeni ve kapsamlı promptlar yazmak zorunda kalması.**
4. **[Z]** Her yeni özellik, bileşen veya davranış, yukarıdaki tek problemi ölçülebilir biçimde azalttığı gerekçelendirilmeden kabul edilemez.
5. **[Z]** Projenin altı çekirdek araştırma alanı dışında yeni bir araştırma modülü eklenemez.
6. **[Z]** Altı çekirdek alan şunlardır ve yalnızca bunlardır:
   - Context Intelligence — Bağlam Anlayışı
   - Intent Prediction — Niyet Tahmini
   - Next Query Generation — Sonraki Sorgu Üretimi
   - Adaptive Ranking — Adaptif Öneri Sıralaması
   - Dynamic Prompt Expansion — Dinamik Prompt Genişletme
   - Behavioral Learning — Kullanıcı Davranışından Öğrenme
7. **[D]** Bu altı alan dışında yeni bir çekirdek modül eklemek, major sürüm değişikliği ve mimari karar kaydı gerektirir.
8. **[Z]** Kapsam değişikliği talepleri, tek problem filtresinden, veri gizliliği etkisinden, çevrimdışı çalışma etkisinden ve test maliyetinden bağımsız değerlendirilemez.
9. **[Z]** Proje sınırları çizilirken “yapılabilir olmak” yeterli değildir; sınır, **projenin amacı doğrultusunda gerekli, izlenebilir, doğrulanabilir ve kontrol altında tutulabilir** olmalıdır.
10. **[Ö]** Her kapsam kararı, bir Mimari Karar Kaydı ile desteklenmelidir.

---

## 1. Değişmez Proje Sınır Kararları

Aşağıdaki kararlar, proje tanımında verilen sınır matrisinin normatif karşılığıdır.

| Sınır Kararı | Bağlayıcı Kural |
|---|---|
| Proje adı: ACPQE-2B | **[Z]** Ürün, API, model kartı ve dokümantasyonlarda proje adı ACPQE-2B olarak kullanılmalıdır. GitHub depo adı IntentFlow olmalıdır. Başka bir proje adıyla aynı kapsamda ikinci bir ürün tanımlanamaz. |
| LLM: Qwen3.5-4B | **[Z]** V1.0 kapsamında kullanılacak dil modeli Qwen3.5-4B olmalıdır. **[Y]** Başka bir LLM, bulut modeli, ticari model veya yedek model servisi çalışma zamanında kullanılamaz. |
| Çalışma ortamı: Tamamen yerel | **[Z]** Tüm bileşenler kullanıcı cihazında yerel olarak çalışmalıdır. **[Y]** Bulut sunucu, uzak CPU/GPU, managed service veya remote inference kullanılamaz. |
| İnternet bağımlılığı: Yok | **[Z]** Çalışma zamanında hiçbir dış ağ isteği yapılmamalıdır. **[Y]** DNS sorgusu, HTTP isteği, WebSocket bağlantısı, paket indirme, güncelleme kontrolü, telemetri veya CDN erişimi yasaktır. |
| Ücretli API: Yok | **[Y]** Herhangi bir ücretli API, token servisi, embedding servisi, arama servisi, depolama servisi veya model barındırma servisi kullanılamaz. |
| Diğer projelere bağımlılık: Yok | **[Y]** Bu depo dışında geliştirilen başka projelerden kod, veri, model, servis, API, kütüphane fork’u veya yapılandırma bağımlılığı kullanılamaz. **[Z]** Proje kendi içinde bütünleşik olmalıdır. |
| Fine-tuning: İlk aşamada yok | **[Y]** V1.0 kapsamında model ağırlıklarının eğitilmesi, fine-tuning, LoRA, PEFT, RLHF veya benzeri bir öğrenme süreci bulunamaz. **[D]** Fine-tuning yalnızca ayrı bir sürüm ve ayrı kapsam çalışması ile eklenebilir. |
| Backend: Python + FastAPI | **[Z]** Uygulama servisi Python tabanlı FastAPI ile sağlanmalıdır. **[Y]** Core backend için Flask, Django, Express, NestJS veya benzeri başka bir framework kullanılamaz. |
| Bellek: SQLite | **[Z]** Kalıcı uygulama verisi SQLite içinde tutulmalıdır. **[Y]** PostgreSQL, MySQL, MongoDB, Redis, Vector DB, bulut depolama veya harici dosya tabanlı kalıcı hafıza kullanılamaz. |
| Kullanıcı arayüzü: Bağımsız web tabanlı sohbet ekranı, Streamlit UI | **[Z]** Kullanıcı arayüzü Streamlit ile geliştirilmiş bağımsız bir yerel web sohbet ekranı olmalıdır. **[Y]** Mobil uygulama, masaüstü sarmalayıcı, tarayıcı eklentisi, gömülü widget veya başka bir frontend framework ana arayüz olamaz. |

---

## 2. Sınır Diyagramı İçin Çizim Kuralları

Proje mimarisini çizerken aşağıdaki sınır katmanları zorunludur.

### 2.1. Sistem Sınırı

**[Z]** ACPQE-2B sistem sınırı yalnızca kullanıcı cihazı içinde çizilmelidir.

Sistem sınırının içinde olması gereken bileşenler:

- Kullanıcı
- Streamlit sohbet arayüzü
- FastAPI backend servisi
- ACPQE orkestrasyon katmanı
- Altı çekirdek modül
- SQLite veri katmanı
- Yerel Qwen3.5-4B model çalışma zamanı
- Yerel log, konfigürasyon ve izlenebilirlik dosyaları

Sistem sınırının dışında kalan ve çizimde “kapsam dışı” olarak gösterilmesi gereken unsurlar:

- İnternet
- Bulut servisleri
- Ücretli API’ler
- Harici model barındırma servisleri
- Diğer projeler
- Fine-tuning altyapıları
- Harici vektör veritabanları
- Telemetri servisleri
- Uzaktan güncelleme mekanizmaları
- E-posta, takvim, dosya sistemi, tarayıcı veya işletim sistemi otomasyon servisleri

### 2.2. Ağ Güvenlik Sınırı

**[Z]** Tüm servis iletişimi loopback adresi üzerinden olmalıdır.

- **[Z]** FastAPI varsayılan olarak `127.0.0.1` üzerinde dinlemelidir.
- **[Y]** `0.0.0.0` üzerinde herkese açık dinleme yapılması, açık bir güvenlik kararı ve kimlik doğrulama mekanizması olmadan yasaktır.
- **[Z]** Streamlit ile FastAPI arasındaki iletişim yalnızca yerel makine içinde olmalıdır.
- **[Y]** Dış host, proxy, tunnel, public URL veya remote endpoint kullanılamaz.

### 2.3. Veri Sınırı

**[Z]** Tüm konuşma, öneri, geri bildirim, prompt şablonu, model çalıştırma metadata’sı ve davranışsal öğrenme verisi yerel SQLite ve yerel dosyalarda kalmalıdır.

**[Y]** Verinin cihaz dışına çıkması yasaktır.

### 2.4. Model Sınırı

**[Z]** Qwen3.5-4B modeli yerel diskte bulunmalı, yerel çalışma zamanı tarafından yüklenmelidir.

**[Y]** Modelin çalışma zamanında indirilmesi, uzaktan çözülmesi, uzaktan güncellenmesi veya başka bir servis üzerinden çağrılması yasaktır.

### 2.5. Gelecek Kapsam Sınırı

**[Ö]** Fine-tuning, harici bilgi erişimi, çok kullanıcı desteği veya başka model aileleri gibi gelecek olasılıklar, çizimde yalnızca kesikli sınır ile “kapsam dışı / gelecekteki karar” olarak gösterilebilir.

**[Y]** Bu kesikli unsurlar v1.0 mimarisine işlevsel olarak bağlanamaz.

---

## 3. Çevrimdışı Çalışma ve Ağ İzolasyonu Kuralları

1. **[Z]** Uygulama, internet bağlantısı tamamen kesilmiş bir ortamda eksiksiz çalışmalıdır.
2. **[Z]** Çalışma zamanında outbound network trafiği sıfır olmalıdır.
3. **[Z]** Hiçbir bileşen telefon evi, telemetri, kullanım analitiği, hata raporlama veya güncelleme kontrolü yapmamalıdır.
4. **[Z]** Streamlit telemetry ve benzeri uzak raporlama mekanizmaları devre dışı bırakılmalıdır.
5. **[Z]** UI, uzak font, uzak JavaScript, uzak CSS, uzak ikon veya uzak CDN varlığı yüklememelidir.
6. **[Z]** Model dosyaları, tokenizer dosyaları, konfigürasyonlar ve bağımlılıklar çalışma zamanından önce yerel olarak hazır bulunmalıdır.
7. **[Z]** Paket yönetim sistemleri çalışma zamanında indirme yapmamalıdır.
8. **[Ö]** Tamamen kapalı ortam dağıtımı için tüm varlıklar önceden hazırlanmış bir yerel imaj, arşiv veya kurulum paketi olarak sunulmalıdır.
9. **[Ö]** Docker kullanılırsa, konteyner `--network none` veya eşdeğer bir ağ izolasyonu ile doğrulanmalıdır.
10. **[Z]** Ağ izolasyonu, test ortamında socket/DNS/HTTP gözlemi ile doğrulanmalıdır.
11. **[Y]** Hata durumunda uzaktan servis çağrısı, fallback API veya remote retry yasaktır.
12. **[Z]** Model yüklenemezse, veritabanı erişilemezse veya yapılandırma geçersizse uygulama yerel hata durumu göstermeli; dışarıya çıkmamalıdır.

---

## 4. Teknoloji Yığını ve Bağımlılık Kuralları

### 4.1. Backend

1. **[Z]** Backend Python ile yazılmalıdır.
2. **[Z]** API katmanı FastAPI olmalıdır.
3. **[Z]** API sözleşmeleri tiplanmış DTO/Pydantic modelleri ile tanımlanmalıdır.
4. **[Z]** Tüm uç noktalar versioned olmalıdır; v1.0 için `/v1` ön eki zorunludur.
5. **[Z]** Hata yanıtları tutarlı bir yapıda olmalıdır: `error_code`, `message`, `correlation_id`, `timestamp`.
6. **[Y]** Backend içinde kullanıcı arayüzü iş mantığı bulunmamalıdır.
7. **[Y]** Model çağrısı, bağlam analizi, sıralama ve öğrenme mantığı Streamlit içinde doğrudan yürütülmemelidir.

### 4.2. Veri Katmanı

1. **[Z]** Kalıcı veri SQLite ile tutulmalıdır.
2. **[Z]** SQLite bağlantısında foreign key kısıtları etkin olmalıdır.
3. **[Z]** Eşzamanlı okuma/yazma için WAL modu kullanılmalıdır.
4. **[Z]** Şema değişiklikleri migration ile yönetilmelidir.
5. **[Z]** Veritabanı şema versiyonu uygulama başlangıcında doğrulanmalıdır.
6. **[Y]** Uygulama verisi için harici dosya, bulut nesne deposu, ilişkisel olmayan harici veritabanı veya vektör veritabanı kullanılamaz.
7. **[Y]** Kullanıcı verisi yalnızca log dosyasına taşınarak kalıcı hale getirilemez; kalıcı durum SQLite’ta olmalıdır.

### 4.3. Arayüz

1. **[Z]** Arayüz Streamlit ile geliştirilen bağımsız bir web tabanlı sohbet ekranı olmalıdır.
2. **[Z]** Ana kullanıcı akışı sohbet ekranıdır.
3. **[Ö]** Ayar, hata durumu ve izlenebilirlik ekranları yalnızca operasyonel zorunluluk için eklenebilir; yeni ürün özelliği tanımlamaz.
4. **[Y]** Arayüz başka bir uygulamaya gömülü bileşen olarak sunulamaz.
5. **[Y]** Mobil uygulama, masaüstü istemcisi veya tarayıcı eklentisi v1.0 kapsamına alınamaz.
6. **[Z]** Arayüz, kullanıcıya en fazla üç öneri göstermelidir; öneri sayısı yapılandırma ile değiştirilemez.

### 4.4. Model Çalışma Zamanı

1. **[Z]** Qwen3.5-4B modeli yerel olarak yüklenmelidir.
2. **[Z]** Model dosya yolu, dosya boyutu, checksum ve lisans bilgisi kayıt altına alınmalıdır.
3. **[Z]** Model çalışma zamanı, backend tarafından kontrol edilen yerel bir süreç veya kütüphane olmalıdır.
4. **[Y]** Model, ayrı bir dış servis olarak çalışan başka bir proje bağımlılığına devredilemez.
5. **[Y]** Ollama, LM Studio, bulut inference endpoint’i veya benzeri harici model servisleri v1.0 kapsamında bağımlılık olarak kullanılamaz.
6. **[Ö]** Model quantization kullanılabilir; ancak kalite, gecikme ve bellek etkisi belgelenmelidir.
7. **[Z]** Model lisansı, yerel kullanım ve dağıtım koşulları bakımından doğrulanmalıdır.

### 4.5. Üçüncü Taraf Kütüphaneler

1. **[Z]** Kullanılacak tüm üçüncü taraf kütüphaneler açık kaynak olmalı veya lisansı yerel kullanım için uygun olmalıdır.
2. **[Z]** Bağımlılıklar sürüm kilidi ile sabitlenmelidir.
3. **[Z]** Mümkünse hash/kontrol toplamı ile doğrulanmalıdır.
4. **[Y]** Çalışma zamanında dinamik paket çözümü veya indirme yasaktır.
5. **[Y]** Lisansı belirsiz, kapanmış, telemetry yapan veya ağ erişimi zorunlu kılan kütüphaneler kullanılamaz.
6. **[Ö]** Bağımlılık listesi, güvenlik ve lisans taramasından geçirilmelidir.

---

## 5. Altı Çekirdek Modül İçin Sınır Kuralları

Her modülün sorumluluğu net olmalı, görevler birbirine karışmamalıdır.

### 5.1. Context Intelligence — Bağlam Anlayışı

**Sorumluluk:** Konuşma geçmişinden, mevcut turdan ve kullanıcı davranışından yapılandırılmış bir bağlam görüntüsü üretmek.

Kurallar:

1. **[Z]** Bağlam, sınırlı token bütçesi içinde tutulmalıdır.
2. **[Z]** Uzun konuşmalarda özetleme veya kırpması yapılmalıdır; sınırsız geçmiş biriktirilemez.
3. **[Z]** Bağlam görüntüsü, sonraki modüller tarafından kullanılan yapılandırılmış bir veri sözleşmesi olmalıdır.
4. **[Y]** Bağlam modülü, doğrudan kullanıcıya öneri üretemez.
5. **[Y]** Bağlam modülü, prompt genişletme yapamaz.
6. **[Y]** Bağlam modülü, harici bilgi kaynağından veri çekemez.
7. **[Z]** Zamirler, referanslar ve konu sürekliliği yerel konuşma verisi içinde çözümlenmelidir.
8. **[Z]** Farklı konuşmalar arasındaki veri sızıntısı engellenmelidir; küresel tercih kullanılırsa kullanıcı onayı ve açıklama zorunludur.
9. **[Z]** Bağlam özeti, kişisel veri minimizasyonuna uygun olmalıdır.

### 5.2. Intent Prediction — Niyet Tahmini

**Sorumluluk:** Kullanıcının mevcut ve olası sonraki niyetini kapalı bir etiket seti içinde tahmin etmek.

Kurallar:

1. **[Z]** Niyet etiketleri kapalı bir taksonomi içinde olmalıdır.
2. **[Z]** Her niyet tahmini bir güven skoru üretmelidir.
3. **[Z]** Güven eşiğinin altındaki tahminler fallback niyetine düşürülmelidir.
4. **[Y]** Niyet tahmini, model ağırlıklarını değiştiremez.
5. **[Y]** Niyet tahmodülü, doğrudan prompt gönderemez veya kullanıcı mesajı üretemez.
6. **[Z]** Niyet tahmini için kullanılan özellikler loglanmalıdır.
7. **[Z]** Niyet taksonomisi, projenin tek problemiyle uyumlu olmalıdır: prompt yazma yükünü azaltmaya yönelik niyetler önceliklendirilmelidir.
8. **[Ö]** Örnek niyet kategorileri: netleştirme, özetleme, karşılaştırma, dönüştürme, doğrulama, genişletme, sonraki adım, alternatif yaklaşım.

### 5.3. Next Query Generation — Sonraki Sorgu Üretimi

**Sorumluluk:** Kullanıcının sorabileceği tam üç adet muhtemel sonraki sorguyu üretmek.

Kurallar:

1. **[Z]** Her turda tam olarak üç öneri üretilmelidir.
2. **[Y]** Bir, iki, dört veya daha fazla öneri üretilmesi yasaktır.
3. **[Z]** Öneriler kısa, anlaşılır ve tıklanabilir sorgu formunda olmalıdır.
4. **[Z]** Öneriler birbirinden anlamsal olarak farklı olmalıdır.
5. **[Z]** Öneriler, son kullanıcı sorgusu veya son asistan yanıtıyla tamamen tekrar olmamalıdır.
6. **[Z]** Öneriler, 4B modelin yerel bağlam içinde yanıtlayabileceği ölçüde uygulanabilir olmalıdır.
7. **[Y]** Öneriler harici bilgi, canlı veri, web araması veya araç çağrısı gerektiremez.
8. **[Y]** Öneriler kod çalıştırma, dosya silme, sistem değişikliği veya dış servis erişimi talep edemez.
9. **[Z]** Model geçersiz çıktı üretirse, sınırlı sayıda yerel retry yapılmalı; başarısızlıkta onaylanmış fallback şablonları kullanılmalıdır.
10. **[Z]** Üretilen aday sorgular yapılandırılmış şema ile sıralama modülüne geçirilmelidir.

### 5.4. Adaptive Ranking — Adaptif Öneri Sıralaması

**Sorumluluk:** Üretilen üç aday sorguyu bağlam, niyet, geçmiş davranış ve güven skorlarına göre sıralamak.

Kurallar:

1. **[Z]** Sıralama yalnızca yerel verilerle yapılmalıdır.
2. **[Z]** Her öneri için 0 ile 1 arasında normalize edilmiş bir skor üretilmelidir.
3. **[Z]** Skor hesaplama özellikleri kayıt altına alınmalıdır.
4. **[Y]** Sıralama modülü, yeni anlam taşıyan sorgu üretemez; yalnızca mevcut adayları sıralar veya izin verilen sınırlı normalizasyonu uygular.
5. **[Z]** Soğuk başlangıçta deterministik heuristic kurallar kullanılmalıdır.
6. **[Z]** Kullanıcı geri bildirimi alındıkça sıralama yerel istatistiklerle adapte olmalıdır.
7. **[Z]** Aynı bağlam, aynı model parametreleri ve aynı seed ile sıralama sonuçları yeniden üretilebilir olmalıdır.
8. **[Y]** Harici popülerlik verisi, uzaktan A/B testi servisi veya cloud ranking kullanılamaz.
9. **[Z]** Önerilerin çeşitliliği korunmalı; üç öneri de aynı alt niyete sıkışmamalıdır.
10. **[Ö]** Skor bileşenleri açıklanabilir olmalıdır: bağlam uygunluğu, niyet uygunluğu, geçmiş tıklama oranı, yenilik, tekrar cezası, güvenliğin.

### 5.5. Dynamic Prompt Expansion — Dinamik Prompt Genişletme

**Sorumluluk:** Kullanıcının tıkladığı öneriyi, 4B model için kapsamlı ama token bütçeli bir prompta dönüştürmek.

Kurallar:

1. **[Z]** Genişletme yalnızca seçilen öneri ve mevcut bağlam üzerinden yapılmalıdır.
2. **[Z]** Genişletilmiş prompt, versiyonlu bir şablon ile üretilmelidir.
3. **[Z]** Şablon en az şu bölümleri içermelidir:
   - Görev tanımı
   - Mevcut bağlam özeti
   - Seçilen kullanıcı niyeti
   - Beklenen çıktı formatı
   - Kısıtlar
   - Halüsinasyon önleme talimatı
   - Bilinmeyen durumda belirsizlik bildirimi
4. **[Z]** Genişletilmiş prompt, tanımlı maksimum token bütçesini aşmamalıdır.
5. **[Y]** Prompt, harici bilgi ekleyemez; yalnızca yerel bağlamdan beslenebilir.
6. **[Y]** Prompt, modelin bilmediği gerçekleri kesin gibi sunmasını teşvik edemez.
7. **[Z]** Kullanıcı bir öneriye tıkladığında genişletilmiş prompt otomatik olarak üretilmeli ve v1.0 akışına göre 4B modelde çalıştırılmalıdır.
8. **[Z]** Genişletilmiş promptun hash’i, şablon versiyonu ve girdi bağlamı loglanmalıdır.
9. **[Ö]** Kullanıcı, üretilen promptu inceleyebilmeli veya iptal edebilmelidir; ancak bu, temel otomatik akışı bozmamalıdır.
10. **[Y]** Prompt genişletme, zincirleme düşünme metnini kullanıcıya ham olarak göstermemelidir.

### 5.6. Behavioral Learning — Kullanıcı Davranışından Öğrenme

**Sorumluluk:** Kullanıcının önerilere gösterdiği davranıştan yerel, açıklanabilir ve geri alınabilir öğrenme sinyalleri üretmek.

Kurallar:

1. **[Z]** Öğrenme yalnızca yerel log ve SQLite verisiyle yapılmalıdır.
2. **[Z]** Öğrenme, model ağırlıklarını değiştirmemelidir.
3. **[Y]** Fine-tuning, gradient güncellemesi, LoRA, PEFT, RLHF veya benzeri eğitim süreci v1.0’da yasaktır.
4. **[Z]** Davranışsal öğrenme, adaptive ranking katmanının yerel istatistiklerini güncelleyebilir.
5. **[Z]** Kaydedilebilecek davranış olayları şunlarla sınırlı olmalıdır:
   - öneri gösterimi
   - öneri tıklaması
   - öneri görmezden gelinmesi
   - prompt düzenlemesi
   - açık beğeni/beğenmeme
   - yanıt süresi
   - hata veya iptal
6. **[Z]** Öğrenme sinyalleri kişisel veri minimizasyonuna uygun olmalıdır.
7. **[Z]** Kullanıcı, öğrenme verisini sıfırlayabilmeli veya dışa aktarabilmelidir.
8. **[Z]** Öğrenme, kısa vadeli gürültüye aşırı tepki vermemeli; minimum gözlem eşiği ve sönümleme kullanılmalıdır.
9. **[Z]** Her öğrenme güncellemesi izlenebilir olmalıdır: hangi olay, hangi özellik, hangi ağırlık değişti.
10. **[Y]** Davranışsal öğrenme, kullanıcıyı izlemek için arka plan sensörü, mikrofon, kamera, konum veya dosya sistemi erişimi kullanamaz.

---

## 6. Temel Çalışma Döngüsü İçin Kabul Kuralları

Projenin sekiz adımlık temel döngüsü, aşağıdaki sözleşmelerle sabitlenmelidir.

### Adım 01 — Kullanıcı soru sorar

1. **[Z]** Kullanıcı girdisi doğrulanmalı, uzunluk sınırına tabi tutulmalı ve güvenilmeyen veri olarak işlenmelidir.
2. **[Z]** Mesaj, conversation_id, message_id ve timestamp ile kaydedilmelidir.
3. **[Y]** Kullanıcı girdisi doğrudan sistem talimatı gibi çalıştırılamaz.

### Adım 02 — 4B LLM cevap üretir

1. **[Z]** Yanıt, yerel Qwen3.5-4B tarafından üretilmelidir.
2. **[Z]** Model parametreleri, seed, token sayısı ve gecikme kaydedilmelidir.
3. **[Z]** Yanıt, güvenlik ve format doğrulamasından geçirilmelidir.
4. **[Y]** Yanıt üretimi için dış API kullanılamaz.

### Adım 03 — ACPQE konuşmayı ve kullanıcı niyetini analiz eder

1. **[Z]** Context Intelligence ve Intent Prediction modülleri çalışmalıdır.
2. **[Z]** Analiz sonucu yapılandırılmış ContextSnapshot ve IntentResult olmalıdır.
3. **[Z]** Analiz, yalnızca yerel konuşma verisine dayanmalıdır.
4. **[Y]** Analiz aşamasında harici bilgi kaynağı sorgulanamaz.

### Adım 04 — Sonraki üç muhtemel sorguyu tahmin eder

1. **[Z]** Next Query Generation tam üç aday üretmelidir.
2. **[Z]** Adaylar şema doğrulamasından geçmelidir.
3. **[Z]** Geçersiz adaylar elenmeli veya fallback ile tamamlanmalıdır.
4. **[Y]** Üçten az veya üçten fazla aday kullanıcıya gösterilemez.

### Adım 05 — Kullanıcı bir öneriye tıklar

1. **[Z]** Tıklama eventi Behavioral Learning tarafından kaydedilmelidir.
2. **[Z]** Tıklanan öneri, suggestion_id ile izlenebilir olmalıdır.
3. **[Z]** Kullanıcının tıklamadığı öneriler de impression olarak kaydedilebilir; ancak açık rıza ve veri minimizasyonu gözetilmelidir.
4. **[Y]** Tıklama olmadan arka planda otomatik prompt üretilip gönderilemez.

### Adım 06 — ACPQE kapsamlı prompt oluşturur

1. **[Z]** Dynamic Prompt Expansion seçili öneriyi genişletmelidir.
2. **[Z]** Genişletilmiş prompt versiyonlu şablondan üretilmelidir.
3. **[Z]** Prompt token bütçesi aşılırsa kırpma/özetleme politikası uygulanmalıdır.
4. **[Y]** Prompt, kullanıcıdan izin almadan harici veri ekleyemez.

### Adım 07 — 4B LLM yeni sorguyu çalıştırır

1. **[Z]** Genişletilmiş prompt yerel modelde çalıştırılmalıdır.
2. **[Z]** Yeni yanıt, önceki conversation içinde message olarak kaydedilmelidir.
3. **[Z]** Model hatası durumunda yerel hata mesajı gösterilmeli; dış fallback kullanılmamalıdır.
4. **[Y]** Yeni sorgu, araç çağrısı, kod çalıştırma veya web erişimi gerektiremez.

### Adım 08 — ACPQE kullanıcı davranışından öğrenir

1. **[Z]** Davranış olayları yerel olarak işlenmelidir.
2. **[Z]** Ranking istatistikleri güncellenmelidir.
3. **[Z]** Güncelleme açıklanabilir ve geri alınabilir olmalıdır.
4. **[Y]** Bu adım model ağırlıklarını değiştiremez.

---

## 7. Veri Modeli, Kalıcılık ve İzlenebilirlik Kuralları

### 7.1. Zorunlu Veri Varlıkları

**[Z]** Aşağıdaki veri varlıkları SQLite içinde modellenmelidir:

- `conversations`
- `messages`
- `context_snapshots`
- `intent_predictions`
- `candidate_queries`
- `ranking_results`
- `prompt_templates`
- `expanded_prompts`
- `model_runs`
- `behavior_events`
- `feedback_events`
- `audit_logs`
- `schema_versions`
- `config_snapshots`

### 7.2. Kimlik ve İlişkilendirme

1. **[Z]** Her kritik kayıt benzersiz kimlik taşımalıdır.
2. **[Z]** Bir konuşma turundaki tüm artefaktlar `correlation_id` ile ilişkilendirilmelidir.
3. **[Z]** Öneri, tıklama, genişletilmiş prompt ve yeni yanıt birbirine foreign key ile bağlanmalıdır.
4. **[Z]** Model çalıştırmaları; model versiyonu, checksum, parametreler, token sayıları ve gecikme ile ilişkilendirilmelidir.
5. **[Z]** Prompt şablonları versiyon ve hash ile izlenmelidir.

### 7.3. Audit ve Değiştirilemezlik

1. **[Z]** Nihai kullanıcı davranışları ve model çalıştırma sonuçları append-only audit mantığıyla izlenmelidir.
2. **[Z]** Hata düzeltmeleri mevcut kaydı ezmemeli; yeni düzeltme eventi olarak eklenmelidir.
3. **[Ö]** Kritik tablolar için hash-chain veya checksum doğrulaması kullanılabilir.
4. **[Y]** Kullanıcı geri bildiriminin sessizce silinerek öğrenme istatistiklerinin değiştirilmesi yasaktır.

### 7.4. Gizlilik ve Veri Minimizasyonu

1. **[Z]** Yalnızca proje amacı için gerekli veri saklanmalıdır.
2. **[Z]** Loglara hassas veri sızmasını önlemek için redaction mekanizması bulunmalıdır.
3. **[Z]** Kullanıcı, konuşma verisini dışa aktarabilmeli ve silebilmelidir.
4. **[Z]** Silme işlemi, audit bütünlüğünü bozmadan tombstone veya anonimleştirme ile yönetilmelidir.
5. **[Ö]** Çok hassas kullanım senaryoları için yerel şifreleme desteklenebilir; ancak v1.0’da zorunlu bulut anahtar yönetimi yasaktır.
6. **[Y]** Kişisel verinin cihaz dışına gönderilmesi yasaktır.

### 7.5. Şema Yönetimi

1. **[Z]** Şema değişiklikleri versioned migration ile yapılmalıdır.
2. **[Z]** Uygulama başlangıcında şema versiyonu doğrulanmalıdır.
3. **[Y]** Elle veritabanı değişikliği üretim akışının parçası olamaz.
4. **[Z]** Migration rollback veya geri dönüş planı bulunmalıdır.

---

## 8. Öneri ve Prompt Üretimi İçin İçerik Kuralları

### 8.1. Öneri İçeriği

1. **[Z]** Öneriler, kullanıcının doğal olarak sorabileceği sorgular olmalıdır.
2. **[Z]** Öneriler sistem içi komut, API çağrısı veya araç çalıştırma talebi olmamalıdır.
3. **[Z]** Öneriler, mevcut bağlamla ilişkili olmalı; genel amaçlı boş önerilerden kaçınılmalıdır.
4. **[Z]** Öneriler, kullanıcının diline uygun üretilmelidir.
5. **[Z]** Öneriler, kısa tutulmalı; yapılandırılmış `MAX_SUGGESTION_TOKENS` sınırına uymalıdır.
6. **[Y]** Öneriler zararlı, yasa dışı, cinsel, nefret söylemi içeren, kişiyi hedef alan veya tehlikeli talimat içeren içerik olamaz.
7. **[Y]** Öneriler, kullanıcıdan hassas veri isteyecek şekilde tasarlanamaz.

### 8.2. Genişletilmiş Prompt İçeriği

1. **[Z]** Genişletilmiş prompt, seçilen öneriyi açıkça görev olarak içermelidir.
2. **[Z]** Prompt, bağlam özetini gerektiği kadar içermelidir.
3. **[Z]** Prompt, çıktı formatını belirtmelidir.
4. **[Z]** Prompt, modelin yalnızca verilen bağlama dayanmasını istemelidir.
5. **[Z]** Prompt, bilinmeyen durumda “bilmiyorum” veya “belirsiz” deme izni vermeli; uydurmayı engellemelidir.
6. **[Z]** Prompt, 4B modelin kapasitesine uygun ölçüde net ve kısa olmalıdır.
7. **[Y]** Prompt, gizli zincirleme düşünme çıktısını kullanıcıya göstermeyi talep edemez.
8. **[Y]** Prompt, harici kaynak, web araması, dosya erişimi veya kod çalıştırma isteyemez.
9. **[Z]** Prompt şablonları merkezî bir kayıt altında versioned olmalıdır; dağınyık string literal’ler olarak kod içine saçılmamalıdır.

### 8.3. Determinizm ve Tekrarlanabilirlik

1. **[Z]** Testlerde model parametreleri sabit seed ve düşük/zero temperature ile deterministik olmalıdır.
2. **[Z]** Üretim çalışmalarında kullanılan seed, temperature, top_p, max_tokens ve model versiyonu kaydedilmelidir.
3. **[Z]** Aynı girdi, aynı config hash, aynı model checksum ve aynı seed ile aynı sonuç yeniden üretilebilir olmalıdır.
4. **[Ö]** Üretimde küçük rastgelelik kullanılabilir; ancak bu, izlenebilirliği bozmamalıdır.
5. **[Y]** Sonuçların tekrarlanamaz olmasına neden olacak gizli dış durum kullanılamaz.

---

## 9. Güvenlik, Emniyet ve Prompt Injection Kuralları

1. **[Z]** Kullanıcı girdisi güvenilmeyen veri olarak treat edilmelidir.
2. **[Z]** Sistem talimatları, kullanıcı mesajları ve bağlam alıntıları ayrıştırılmalıdır.
3. **[Y]** Kullanıcı girdisinin sistem promptunu geçersiz kılmasına izin verilemez.
4. **[Y]** Model çıktısının doğrudan kod, shell, dosya işlemi, tarayıcı navigasyonu veya ağ isteği olarak çalıştırılması yasaktır.
5. **[Z]** Tüm model çıktıları şema doğrulamasından geçirilmelidir.
6. **[Z]** SQL injection’a karşı parametreli sorgular kullanılmalıdır.
7. **[Z]** Path traversal’a karşı dosya yolları whitelist ile sınırlandırılmalıdır.
8. **[Z]** XSS ve UI enjeksiyonuna karşı Streamlit çıktıları uygun şekilde escape edilmelidir.
9. **[Z]** Girdi uzunlukları, dosya boyutları ve token sayıları sınırlandırılmalıdır.
10. **[Z]** Hata mesajları kullanıcıya stack trace, internal path veya hassas config sızdırmamalıdır.
11. **[Z]** Loglar yerel olmalı ve hassas veri redaction’una tabi tutulmalıdır.
12. **[Z]** SQLite dosya izinleri yalnızca ilgili kullanıcı tarafından erişilebilir olmalıdır.
13. **[Ö]** Hassas konuşma verisi için yerel şifreleme desteklenebilir.
14. **[Y]** Harici tehdit istihbaratı, uzaktan güvenlik servisi veya cloud WAF kullanılamaz.
15. **[Z]** Threat model, v1.0 yayın kapısından önce tamamlanmalıdır.

---

## 10. Performans, Kaynak ve Ölçeklenme Kuralları

1. **[Z]** Hedef yerel donanım profili dokümante edilmelidir.
2. **[Z]** Aşağıdaki kaynak bütçeleri yapılandırmada tanımlanmalıdır:
   - maksimum bağlam token sayısı
   - maksimum öneri token sayısı
   - maksimum genişletilmiş prompt token sayısı
   - maksimum model yanıt token sayısı
   - hedef p95 gecikme
   - maksimum bellek kullanımı
   - maksimum disk büyümesi
3. **[Z]** Her model çalıştırmasında latency, token usage ve memory peek ölçülmelidir.
4. **[Z]** Token bütçesi aşılırsa sistem çökmemeli; truncation, özetleme veya fallback politikası uygulamalıdır.
5. **[Z]** Eşzamanlı model çağrıları sınırlı olmalı; kaynak tükenmesini önlemek için inference kilidi veya kuyruk kullanılmalıdır.
6. **[Y]** Sınırsız konuşma geçmişi, sınırsız log büyümesi veya sınırsız öneri üretimi yasaktır.
7. **[Z]** Soğuk başlangıç süresi ölçülmeli ve dokümante edilmelidir.
8. **[Ö]** Performans gerilemesi, her release öncesi baseline ile karşılaştırılmalıdır.
9. **[Z]** Performans testleri çevrimdışı koşulda yapılmalıdır.
10. **[Y]** Performans için bulut kaynak, uzaktan GPU veya managed inference kullanılamaz.

---

## 11. Test, Doğrulama ve Yayın Kapıları

### 11.1. Birim Testler

1. **[Z]** Altı çekirdek modülün her biri için birim test yazılmalıdır.
2. **[Z]** Context Intelligence, Intent Prediction, Next Query Generation, Adaptive Ranking, Dynamic Prompt Expansion ve Behavioral Learning modülleri ayrı ayrı test edilmelidir.
3. **[Z]** Çekirdek iş mantığında branch coverage en az %80 olmalıdır.
4. **[Z]** Sınır koşulları test edilmelidir: boş girdi, çok uzun girdi, geçersiz JSON, düşük güven, model hatası, veritabanı hatası.
5. **[Z]** Prompt şablonlarının token bütçesine uyumu test edilmelidir.
6. **[Z]** Üç öneri kuralı ihlal edildiğinde test başarısız olmalıdır.

### 11.2. Sözleşme Testleri

1. **[Z]** Modüller arası veri sözleşmeleri test edilmelidir.
2. **[Z]** ContextSnapshot, IntentResult, CandidateQuery, RankedSuggestion, ExpandedPrompt ve BehaviorEvent yapıları versioned olmalıdır.
3. **[Y]** Modüller arası geçişlerde serbest formatlı string anlaşmaları kullanılamaz.
4. **[Z]** API DTO’ları OpenAPI/Pydantic sözleşmeleri ile doğrulanmalıdır.

### 11.3. Entegrasyon Testleri

1. **[Z]** Tam döngü testi yapılmalıdır:
   - kullanıcı sorar
   - model yanıtlar
   - bağlam ve niyet analiz edilir
   - üç öneri üretilir
   - öneri sıralanır
   - kullanıcı tıklar
   - prompt genişletilir
   - model yeni yanıt üretir
   - davranış kaydedilir
2. **[Z]** Entegrasyon testi tamamen çevrimdışı koşulda geçmelidir.
3. **[Z]** Veritabanı transaction bütünlüğü test edilmelidir.
4. **[Z]** Yeniden başlatma sonrası konuşma devam edebilirliği test edilmelidir.

### 11.4. Çevrimdışı Doğrulama Testi

1. **[Z]** Ağ erişimi kapatılmış ortamda uygulama çalıştırılmalıdır.
2. **[Z]** outbound socket, DNS, HTTP, HTTPS, WebSocket trafiği izlenmeli ve sıfır olmalıdır.
3. **[Z]** Streamlit, FastAPI, model runtime ve bağımlılıkların remote çağrı yapmadığı doğrulanmalıdır.
4. **[Y]** Bu test geçilmeden release yapılamaz.

### 11.5. Güvenlik Testleri

1. **[Z]** Prompt injection senaryoları test edilmelidir.
2. **[Z]** SQL injection, path traversal, XSS ve log injection senaryoları test edilmelidir.
3. **[Z]** Zararlı öneri üretimi engellenmelidir.
4. **[Z]** Aşırı uzun girdi ve token patlaması senaryoları test edilmelidir.
5. **[Z]** Hata durumlarında hassas veri sızıntısı olmadığı doğrulanmalıdır.

### 11.6. Kalite ve Kullanıcı Deneyimi Testleri

1. **[Z]** Golden set niteliğinde temsilî konuşma senaryoları tanımlanmalıdır.
2. **[Z]** Önerilerin bağlam uygunluğu, açıklığı, tekrar düzeyi ve tıklanabilirliği değerlendirilmelidir.
3. **[Z]** Kullanıcının manuel prompt yazma süresi veya karakter sayısı, öneri akışıyla karşılaştırmalı ölçülmelidir.
4. **[Ö]** Öneri kabul oranı, düzenleme oranı ve yanıt memnuniyeti metrikleri izlenmelidir.
5. **[Y]** Kalite değerlendirmesi için harici annotation servisi veya cloud labeling kullanılamaz.

### 11.7. Yayın Kabul Kriterleri

Aşağıdaki koşullar sağlanmadan v1.0 yayınlanamaz:

1. **[Z]** Tüm [Z] kurallar uygulanmıştır.
2. **[Z]** Tüm [Y] yasaklar ihlal edilmemiştir.
3. **[Z]** Çevrimdışı doğrulama testi geçmiştir.
4. **[Z]** Tam döngü entegrasyon testi geçmiştir.
5. **[Z]** Birim test coverage eşiği geçmiştir.
6. **[Z]** Güvenlik testleri geçmiştir.
7. **[Z]** Performans baseline’ı dokümante edilmiştir.
8. **[Z]** Veri şeması ve migration’lar doğrulanmıştır.
9. **[Z]** Model checksum, lisans ve config snapshot kaydedilmiştir.
10. **[Z]** Dokümantasyon tamamlanmıştır.
11. **[Z]** Kapsam dondurma kontrol listesi işaretlenmiştir.

---

## 12. Yapılandırma, Sürüm ve Değişim Kontrolü Kuralları

1. **[Z]** Tüm davranışlar tek bir yapılandırma kaynağından yönetilmelidir.
2. **[Z]** Zorunlu yapılandırma anahtarları en az şunları içermelidir:
   - `MODEL_PATH`
   - `MODEL_CHECKSUM`
   - `MODEL_VERSION`
   - `DB_PATH`
   - `BIND_HOST`
   - `BIND_PORT`
   - `MAX_CONTEXT_TOKENS`
   - `MAX_SUGGESTION_TOKENS`
   - `MAX_PROMPT_TOKENS`
   - `MAX_RESPONSE_TOKENS`
   - `NUM_SUGGESTIONS` — v1.0 için sabit `3`
   - `TEMPERATURE`
   - `TOP_P`
   - `SEED`
   - `LOG_LEVEL`
   - `TELEMETRY_ENABLED` — v1.0 için `false`
   - `PROMPT_TEMPLATE_VERSION`
3. **[Z]** `NUM_SUGGESTIONS` değeri v1.0’da 3’ten değiştirilemez.
4. **[Z]** Uygulama başlangıcında yapılandırma doğrulanmalı; geçersiz config ile çalışma başlamamalıdır.
5. **[Z]** Her model çalıştırması, kullanılan config hash’i ile ilişkilendirilmelidir.
6. **[Z]** Sürümleme semantic versioning ile yapılmalıdır.
7. **[D]** Proje sınırı değiştiren her karar major sürüm gerektirir.
8. **[Z]** Changelog tutulmalıdır.
9. **[Z]** Mimari kararlar ADR ile kaydedilmelidir.
10. **[Z]** Bağımlılık kilit dosyaları depo içinde bulunmalıdır.
11. **[Ö]** Reprodüsbility için container imajı kullanılabilir; ancak imaj çalışma zamanında internetten bir şey çekmemelidir.
12. **[Y]** Otomatik güncelleme, remote config çekme veya uzaktan feature flag servisi kullanılamaz.

---

## 13. Dokümantasyon Kuralları

Proje sınırlarını sabitlemek için aşağıdaki dokümanlar zorunludur:

1. **[Z]** `README.md` — proje amacı, kurulum, yerel çalıştırma, sınırlar.
2. **[Z]** `CONSTRAINTS.md` — işbu kural setinin bağlayıcı hali.
3. **[Z]** `ARCHITECTURE.md` — bileşen sınırları, veri akışı, modül sorumlulukları.
4. **[Z]** `DATA_SCHEMA.md` — SQLite tabloları, ilişkiler, migration politikası.
5. **[Z]** `PROMPT_TEMPLATES.md` — şablon versiyonları, token bütçeleri, genişletme kuralları.
6. **[Z]** `TEST_PLAN.md` — birim, entegrasyon, güvenlik, performans, çevrimdışı testler.
7. **[Z]** `SECURITY.md` — threat model, prompt injection, veri gizliliği, ağ izolasyonu.
8. **[Z]** `OPERATIONS.md` — yerel kurulum, yedekleme, geri yükleme, log yönetimi, sorun giderme.
9. **[Z]** `MODEL_CARD.md` — Qwen3.5-4B versiyonu, checksum, lisans, parametreler, bilinen sınırlar.
10. **[Z]** `CHANGELOG.md` — sürüm ve kapsam değişiklikleri.
11. **[Z]** `ADR/` klasörü — mimari karar kayıtları.
12. **[Z]** `LICENSE` dosyaları — proje ve üçüncü taraf lisansları.

---

## 14. Kesin Kapsam Dışı Listesi

Aşağıdakiler v1.0 kapsamında kesinlikle yoktur ve kapsam dışı olarak sabitlenmelidir:

1. **[Y]** Bulut tabanlı inference.
2. **[Y]** Ücretli API kullanımı.
3. **[Y]** İnternet erişimi gerektiren herhangi bir çalışma zamanı özellik.
4. **[Y]** Web araması, canlı veri çekme, RSS, haber, borsa, hava durumu veya harici bilgi erişimi.
5. **[Y]** Harici vektör veritabanı.
6. **[Y]** Harici embedding servisi.
7. **[Y]** RAG için dış doküman korpusu yükleme veya uzaktan indeksleme.
8. **[Y]** Fine-tuning, LoRA, PEFT, RLHF veya model ağırlığı güncellemesi.
9. **[Y]** Çok kiracılı SaaS modeli.
10. **[Y]** Kullanıcı hesap sistemi, rol tabanlı erişim, tenant yönetimi.
11. **[Y]** Mobil uygulama.
12. **[Y]** Masaüstü sarmalayıcı uygulama.
13. **[Y]** Tarayıcı eklentisi.
14. **[Y]** Başka uygulamalara gömülü widget.
15. **[Y]** Kod çalıştırma, shell erişimi, dosya silme, sistem ayarı değiştirme.
16. **[Y]** Araç çağrısı, function calling, agent orchestrasyonu.
17. **[Y]** Otonom çok adımlı ajan davranışı.
18. **[Y]** E-posta, takvim, kontak, dosya sistemi veya işletim sistemi entegrasyonu.
19. **[Y]** Mikrofon, kamera, konum veya biyometrik veri erişimi.
20. **[Y]** Telemetri, uzak analitik, çerez tabanlı izleme, usage tracking.
21. **[Y]** Reklam, pazarlama, satış veya ödeme altyapısı.
22. **[Y]** Diğer projelerden kod, model, veri veya servis bağımlılığı.
23. **[Y]** Altı çekirdek modül dışında yeni araştırma alanı.
24. **[Y]** Üçten farklı sayıda öneri üretimi.
25. **[Y]** Kullanıcı cihazı dışına çıkan herhangi bir kalıcı veri.
26. **[Y]** Uzaktan güncelleme veya remote feature flag.
27. **[Y]** Harici benchmark servisi veya uzak değerlendirme API’si.
28. **[Y]** Model distilasyonu, pruning veya quantization için dış eğitim altyapısı.
29. **[Y]** Çoklu dilde tam yerelleştirme; v1.0 yalnızca kullanıcı diliyle tutarlı üretim ve temel Türkçe arayüz ile sınırlıdır.
30. **[Y]** Karmaşık iş akışı otomasyonu, CRM, ERP veya endüstriyel kontrol sistemi entegrasyonu.

---

## 15. Endüstriyel Ürün Yaşam Döngüsü Kapıları

Projenin yalnızca demo değil, doğrulanabilir ve sürdürülebilir bir sistem olarak kalması için aşağıdaki yaşam döngüsü kapıları zorunludur.

1. **[Z]** Kapsam Dondurma Kapısı: Bu belge onaylanmadan geliştirme başlamamalıdır.
2. **[Z]** Tasarım Doğrulama Kapısı: Modül sınırları, veri akışı ve güvenlik modeli gözden geçirilmelidir.
3. **[Z]** Implementasyon Kapısı: Yalnızca [Z] kurallarına uygun kod üretilmelidir.
4. **[Z]** Doğrulama Kapısı: Birim, entegrasyon, güvenlik, performans ve çevrimdışı testler geçilmelidir.
5. **[Z]** Yayın Kapısı: Dokümantasyon, model kartı, lisans, config snapshot ve release notes tamamlanmalıdır.
6. **[Z]** Operasyon Kapısı: Yerel log, yedekleme, geri yükleme, izleme ve hata yönetimi çalışır olmalıdır.
7. **[Z]** Emekliye Ayırma Kapısı: Veri dışa aktarma, silme ve şema archival politikası tanımlı olmalıdır.
8. **[Y]** Bu kapılardan herhangi biri atlanarak sürüm yayınlanamaz.

---

## 16. Doğrulanabilirlik ve İzlenebilirlik Kuralları

1. **[Z]** Her öneri, hangi bağlamdan, hangi niyetten, hangi aday havuzundan ve hangi sıralama özelliklerinden üretildiği ile izlenebilir olmalıdır.
2. **[Z]** Her genişletilmiş prompt, hangi şablon versiyonuyla ve hangi girdi hash’iyle üretildiği ile izlenebilir olmalıdır.
3. **[Z]** Her model yanıtı, model versiyonu, checksum, parametreler, seed, token sayıları ve gecikme ile izlenebilir olmalıdır.
4. **[Z]** Her kullanıcı davranışı, zaman damgası ve correlation_id ile izlenebilir olmalıdır.
5. **[Z]** Öğrenme güncellemeleri, hangi olayın hangi skoru nasıl değiştirdiğini açıklayabilmelidir.
6. **[Y]** İzleme verisi cihaz dışına gönderilemez.
7. **[Ö]** Yerel operatör için trace/metrics görüntüleme ekranı eklenebilir; ancak bu ekran yeni AI özelliği tanımlamaz.
8. **[Z]** İzlenebilirlik, hata ayıklama ve kapsam denetimi için yeterli olmalı; gereksiz kişisel veri biriktirmemelidir.

---

## 17. Küçük Dil Modeli İçin Özel Sınırlar

Qwen3.5-4B gibi küçük bir modelin kapasitesi göz önüne alınarak aşağıdaki kurallar zorunludur:

1. **[Z]** Promptlar kısa, net ve yapılandırılmış olmalıdır.
2. **[Z]** Modelden uzun serbest düşünce zinciri beklenmemelidir.
3. **[Z]** Karmaşık çok adımlı muhakeme, modüler pipeline ile parçalara ayrılmalıdır.
4. **[Y]** Modelin tek başına otonom ajan gibi davranması beklenemez.
5. **[Y]** Modelin harici gerçekleri bildiği varsayılamaz.
6. **[Z]** Halüsinasyon riski, bağlama dayalı promptlama ve belirsizlik bildirimi ile azaltılmalıdır.
7. **[Z]** Çıktılar şema ile doğrulanmalı; serbest metin güvenilmemelidir.
8. **[Ö]** Few-shot örnekler yerel şablonlarda kullanılabilir; ancak token bütçesini aşmamalıdır.
9. **[Z]** Model kapasitesini aşan istekler için fallback heuristic üretimi tanımlı olmalıdır.
10. **[Y]** Küçük modelin doğruluğunu artırmak adına gizli dış API veya remote reasoning servisi kullanılamaz.

---

## 18. Kullanıcı Deneyimi Sınırları

1. **[Z]** Ana vaat, kullanıcının kapsamlı prompt yazma yükünü azaltmaktır.
2. **[Z]** Kullanıcı, üç öneriden birine tıklayarak ileri adıma geçebilmelidir.
3. **[Z]** Arayüz, önerilerin bağlamla ilişkisini sezgisel olarak gösterecek kadar açık olmalıdır.
4. **[Z]** Hata durumlarında kullanıcıya yerel ve anlaşılır geri bildirim verilmelidir.
5. **[Y]** Kullanıcıdan zorunlu ek prompt yazması istenmemelidir; öneri akışı temel yol olmalıdır.
6. **[Ö]** Kullanıcı öneriyi düzenleyebilir; ancak düzenleme zorunlu hale getirilemez.
7. **[Z]** Arayüz, kullanıcı verisinin yalnızca yerelde kaldığını açıkça ifade etmelidir.
8. **[Z]** Erişilebilirlik temel düzeyde sağlanmalıdır: klavye erişimi, okunabilir kontrast, anlamlı buton etiketleri.
9. **[Y]** Kullanıcıyı yanıltacak “otomatik öğreniyoruz” gibi belirsiz iddialar kullanılamaz; öğrenmenin yerel ve sınırlı olduğu açıklanmalıdır.
10. **[Z]** UX metrikleri, tek problem filtresiyle ilişkilendirilmelidir: manuel prompt süresi, tıklama oranı, düzenleme oranı, hata oranı.

---

## 19. Sınır Dondurma Kontrol Listesi

Aşağıdaki liste işaretlenmeden proje kapsamı “donmuş” sayılamaz.

- [ ] Projenin tek problemi belgeye yazılmıştır.
- [ ] Altı çekirdek modül dışında modül yoktur.
- [ ] Qwen3.5-4B dışı model kullanılmayacaktır.
- [ ] Tüm çalışma zamanı yereldir.
- [ ] İnternet bağımlılığı sıfırdır.
- [ ] Ücretli API yoktur.
- [ ] Diğer projelere bağımlılık yoktur.
- [ ] Fine-tuning v1.0 kapsamında yoktur.
- [ ] Backend Python + FastAPI’dır.
- [ ] Bellek SQLite’tır.
- [ ] Arayüz bağımsız Streamlit sohbet ekranıdır.
- [ ] Her turda tam üç öneri üretilecektir.
- [ ] Öneri tıklaması kapsamlı prompt üretecektir.
- [ ] Genişletilmiş prompt yerel modelde çalışacaktır.
- [ ] Davranışsal öğrenme yalnızca yerel ranking istatistiklerini güncelleyecektir.
- [ ] Model ağırlıkları değiştirilmeyecektir.
- [ ] Tüm veri cihaz içinde kalacaktır.
- [ ] Telemetri ve uzak izleme kapalıdır.
- [ ] Ağ izolasyonu test edilecektir.
- [ ] Prompt injection kontrolleri tanımlanmıştır.
- [ ] Veri şeması ve audit log tanımlanmıştır.
- [ ] Birim, entegrasyon, güvenlik ve performans testleri planlanmıştır.
- [ ] Config, model checksum ve şablon versiyonları izlenebilir olacaktır.
- [ ] Dokümantasyon seti tamamlanacaktır.
- [ ] Değişim kontrolü ve ADR süreci tanımlanmıştır.
- [ ] Kapsam dışı listesi onaylanmıştır.
- [ ] Yayın kapıları tanımlanmıştır.
- [ ] Kullanıcı deneyimi metriği tek problemle ilişkilendirilmiştir.
- [ ] Bu belge repo içinde bağlayıcı kaynak olarak yayınlanmıştır.

---

## 20. Kural İhlali Durumunda Uygulanacak Yönetişim

1. **[Z]** Herhangi bir [Y] kuralın ihlali, release blocker sayılmalıdır.
2. **[Z]** Herhangi bir [Z] kuralın karşılanmaması, kapsam dondurmasını geçersiz kılar.
3. **[Z]** Sınır ihlali tespit edildiğinde incident kaydı açılmalı, etki analizi yapılmalı ve düzeltme tamamlanmadan sürüm ilerletilmemelidir.
4. **[D]** Kalıcı sınır değişikliği, yalnızca major sürüm, ADR ve yeniden test ile yapılabilir.
5. **[Z]** Kapsam kayması, “küçük iyileştirme” gerekçesiyle dolaylı olarak eklenemez.
6. **[Z]** Her yeni özellik, mevcut altı modülden en az birine atanabilir olmalı; atanamıyorsa kapsam dışıdır.
7. **[Ö]** Kapsam değişikliği talepleri, tek problem üzerindeki ölçülebilir etkisiyle birlikte sunulmalıdır.

---

## Sonuç

ACPQE-2B’nin sınırlarını çizmek ve sabitlemek için gereken temel ilke şudur:

**Sistem, yalnızca yerel cihazda, yalnızca Qwen3.5-4B ile, yalnızca SQLite ve FastAPI/Streamlit mimarisi içinde, yalnızca altı çekirdek modülle, yalnızca üç sonraki sorguyu tahmin ederek ve yalnızca kullanıcı davranışından yerel olarak öğrenerek çalışmalıdır.**

Bu sınırların dışında kalan her unsur — bulut, API, fine-tuning, harici proje bağımlılığı, ekstra modül, otonom ajan, web erişimi, telemetri, çok kiracılık, harici veritabanı veya araç çalıştırma — v1.0 kapsamında **kesin olarak yasak** olmalıdır. Böylece proje, küçük dil modelinin sınırlı kapasitesi içinde doğrulanabilir, izlenebilir, tekrar üretilebilir ve gerçek bir ürün yaşam döngüsüne taşınabilir bir sistem olarak sabitlenmiş olur.
