# F01.01–F01.10 teknik denetim — PR #3 üzerine düzeltme

İncelenen head: 12c21d6063b4a7308fa1dfa9b1ecdc04ac9ed3c1. PR #3 açık, merge edilmedi. Düzeltme PR'ı onun dalını hedefler; main'e doğrudan gönderilmez. CONSTRAINTS ve AGENTS değişmez. F02 bloke.

| Alan | Bulgu / düzeltme | Durum |
|---|---|---|
| F01.01 runtime | 0.3.38 PyPI sürümü mevcut; native qwen35 ve CUDA build gerçek cihazda doğrulanmadı; sdist hash provisioning adımına eklendi | Kısmi |
| F01.02 loader | Load aşamasında dış ağ girişimi kontrolü, özel token smoke kontrolü ve native info | Kod, gerçek model bekliyor |
| F01.03 hash | Sabit artifact SHA yayıncıyla aynı; dosya değişimi kontrolü; TOCTOU ve yerel dizin izinleri açık risk | Kod, gerçek dosya bekliyor |
| F01.04 inference | Reset talebi, safe hata, output marker filtreleri, latency ayrımı | Kod, gerçek runtime bekliyor |
| F01.05 tokenizer | Qwen metin-only template non-thinking suffix upstream ile uyumlu; gerçek vocab special-token kontrolü | Kaynak doğrulandı; tokenizer test bekliyor |
| F01.06 budget | Boş token dizisi ve kontrol marker reddi; eski tam tur kırpma korunur | Kod |
| F01.07 config | Bounded config read, Windows reserved path/UNC/symlink, model disk bütçesi | Kod |
| F01.08 offline | getnameinfo audit yalnız sockaddr içerir; eski kod args[1] okuyordu. Connect/sendto önce native DNS yapabilir; Python wrapper + hook probe + loopback | İzole test geçti; OS/native bekliyor |
| F01.09 metrics | RSS/VRAM sample/error counters, native runtime info, smoke gate; WDDM per-process VRAM olmayabilir | İzole gate test geçti; gerçek ölçüm yok |
| F01.10 acceptance | Nonzero exit for p95/length/missing metrics/network; gerçek kabul ayrı | Bloke |

## Kaynak doğrulaması
- https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/blob/e16cafb2dd14c4371d49ba6447e0e9cb558b4bc9/Qwen3.5-2B-Q4_K_M.gguf (SHA-256 sabit)
- https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/chat_template.jinja (text-only non-thinking)
- https://pypi.org/project/llama-cpp-python/0.3.38/ (sürüm ve sdist SHA-256)
- https://docs.python.org/3/library/audit_events.html (socket event args)
- https://llama-cpp-python.readthedocs.io/en/latest/api-reference/ (API, sürüme özel native ABI testi yerine geçmez)

## Gerçek test kapsamı
Linux CPython 3.13.5. Git clone DNS başarısız; GitHub connector üzerinden 9 Python modülü, iki test dosyası ve config.example.json yerel ortama birebir aktarıldı. 12/12 Git blob SHA eşleşti. `python -m compileall -q llm tests` PASS. `python -m unittest discover -s tests -v`: 11/11 PASS (6 mevcut + 5 yeni), 1.501 s. `python -m llm.smoke --config config.example.json --runs 1`: MODEL_FILE_MISSING, exit 1 (beklenen negatif test). Ek doğrudan kontroller: 6 Windows path varyantı, 64 KiB config sınırı, symlink escape ve gerçek CPU RSS örnekleyicisi başarılı. CPU RSS örnekleyici testi inference değildir. Gerçek GGUF, llama_cpp, Windows/CUDA, native trafik ve gerçek performans testleri NOT RUN.

## Açık kabul riskleri
Platform wheel ve build-time transitive lock/hash seti üretilmedi; PyPI sdist hash tek başına yeterli değil. CPU/GPU native yükleme, gerçek tokenizer ve hibrit recurrent context state, repeatability, peak memory ve OS düzeyinde dış trafik testleri bekliyor. Python audit katmanı native sandbox değildir. F01.10 kabul edilmeden F02 açılmaz.
