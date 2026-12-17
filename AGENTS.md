# IntentFlow — Ajan çalışma sözleşmesi

## İlk iş
1. CONSTRAINTS.md tamamını oku; normatif kaynak odur. README.md, ROADMAP.md, STATUS.md ve ARCHITECTURE.md oku.
2. GitHub main, mevcut PR'lar ve ilgili dosyaları denetle. Bir fazı tamamlanmış varsayma.
3. ROADMAP.md'deki ilk uygulanmamış iş paketini seç. İlgili phases/Fxx.md ve diğer tasarım belgelerini oku. ADR 0004 uyarınca gerçek cihaz kabulü sonradan yapılabilir; kodlama ön koşulu önceki fazın kaynak sözleşmesidir. Gerçek kabul ve yayın kapıları atlanamaz.
4. Aynı işi yapan açık PR varsa yeni kopya açma; mevcut PR'a inceleme öner.
5. Tek bir küçük ve izlenebilir değişiklik seç. Dal adı: feature/fxx-kisa-amac veya docs/fxx-kisa-amac. main'e doğrudan push/merge yapma. Sahibin incelemesi için PR aç.
6. PR açıklamasında faz, CONSTRAINTS bölüm numaraları, değişen dosyalar, neden, gerçek doğrulama komutları/sonuçları, eksikler ve sonraki adım bulunsun. Test çalıştırılamadıysa açıkça yaz; PASS uydurma.
7. Başarı ölçütü: tek problemde ölçülebilir fayda. Sahte/hardcoded üretim önerisi, mock ile gerçek kabul, gizli API veya yeni çekirdek modül yasak.
8. STATUS.md'de yalnızca kanıtla desteklenen durumu öner; sahibin onayı/merge ve gerçek kabul ayrı durumlardır. Otomatik merge veya release yok. PC ajanı docs/PC-AGENT-ACCEPTANCE.md dosyasını izler.

## Bağlayıcı kararlar
Repo IntentFlow; akademik ad ACPQE-2B. Tek model Qwen3.5-2B. Altı modül, tam üç öneri. Python/FastAPI, SQLite, Streamlit (ve ADR 0007 uyarınca Node.js/React Studio). Dış ağ, ücretli API, sınırsız otonom ajan, fine-tuning, diğer proje bağımlılığı yasak; ADR 0008 uyarınca yalnızca salt okunur/deterministik sınırlı yerel araç çağırma (`tools`) izinlidir. Üretim sistemindeki otonom ajan yasağı, bu depoyu geliştiren kodlama ajanlarının PR çalışmasını yasaklamaz.
Ajanlar kapsam belgesini sessizce değiştiremez. Çelişki varsa ADR önerisi ve sahip onayı gerekir.
Model ağırlıklarını, SQLite kullanıcı verisini, logları, gizli bilgileri veya büyük binary dosyaları commit etme.
