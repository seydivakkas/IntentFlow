# ADR 0004 — Implementasyon ve gerçek cihaz kabulünün ayrılması

Durum: Kullanıcı kararı (6 Aralık 2026). Kullanıcı bütün F yapısının önce kurulmasını, daha sonra kendi Windows bilgisayarındaki ajanla klonlayıp test etmeyi istedi.

- F00 kapsamı ve CONSTRAINTS.md değişmez. F01–F12 implementasyonu sırasıyla hazırlanabilir; gerçek model/donanım kabulünün beklenmesi sonraki fazın kaynak kodu geliştirmesini bloke etmez.
- Kodun yazılması, PR merge'i, birim testi, gerçek model testi, faz kabulü ve v1.0 yayını farklı durumlar olarak kaydedilir. Hiçbir kanıt uydurulmaz.
- Bütün gerçek kabul/yayın kapıları (özellikle CONSTRAINTS §11, §15, §19, §20) aynen korunur. F12 yalnız release hazırlığı; v1.0 yayınlamak/etiketlemek veya kabul edilmiş göstermek yasak.
- F01 gerçek kabulü başta olmak üzere bağımlı fazların gerçek kabulü kullanıcının PC'sinde sırayla kanıtlanır. Hata bulunursa önce düzeltme PR'ı.
- AGENTS.md ve ROADMAP.md yalnız geliştirme sırası konusunda bu karara uyarlanır. Diğer teknoloji ve kapsam sınırları değişmez.

## GitHub bütünlük notu
PR #3, #4 ve #5 merge edilmiş görünüyordu; main a90f8f0 ağacında #4/#5 içerikleri bulunmuyordu. Başlangıç commit'i 485919f, #5 head 0ed9cdf ağacını geri taşıyarak önceki F01 düzeltmelerini ve Windows otomasyonunu korur. Gerçek kabul değildir.
