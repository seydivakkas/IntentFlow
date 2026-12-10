---
trigger: glob
globs: "**/*.{tsx,jsx,ts,js,html,css,scss,vue,svelte}"
description: "UI, chat arayüzü, stil ve erişilebilirlik değişikliklerinde DESIGN.md kurallarını uygula."
---

# UI ve Erişilebilirlik Zorunlu Kuralı

1. Herhangi bir arayüz, bileşen veya stil düzenlemesi yapmadan önce proje kökündeki `DESIGN.md` dosyasını oku ve birebir uygula.
2. `DESIGN.md` içindeki renk token'ları ve tipografi dışında yeni renk/font ekleme.
3. Chat mesajlarında kullanıcı (sağ) ve karşı taraf (sol) ayrımını hem hizalama hem kontrast ile garanti et.
4. Özel erişilebilirlik/modal/dropdown kodu yazmak yerine varsa `shadcn/ui`, `radix-ui/primitives`, `assistant-ui` veya `prompt-kit` kullan.
5. Değişikliği bitirmeden önce `DESIGN.md` Bölüm 8'deki 5 maddelik Delivery Gate kontrolünü (ve kuruluysa `anti-slop` / `impeccable audit` denetimini) çalıştır.
