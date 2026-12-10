# ADR 0008 — Sınırlı Yerel Araç Çağırma (Bounded Local Function Calling)

## Durum
Kabul Edildi — Repo sahibi (`@seydivakkas`) talebi doğrultusunda (`feature/f09-studio-ui`) yürürlüğe alındı.

## Bağlam
`AGENTS.md` ve `CONSTRAINTS.md` v1.0 kapsamı, küçük yerel modelin güvenliğini ve öngörülebilirliğini korumak için dış ağa açık veya otonom ajan döngülerine izin vermiyordu. Ancak Ollama `/api/chat` arayüzünde yerel `tools` destekli modeller (`hati-glint-sql:latest`, `qwen3.5:4b`, `gemma4:12b`) aktif kullanıldığından, repo sahibi tamamen yerel, salt okunur/deterministik işlevlerle **araç çağırma (`tools` / `message.tool_calls`)** yeteneğinin açılmasını ve kullanım yönergelerinin belgelenmesini talep etti.

## Karar
1. **Sınırlı ve Tamamen Yerel Araç Seti (`server/src/acpqe/localTools.ts`)**:
   - Yalnızca deterministik, salt okunur, dış ağsız ve dosya/kabuk mutasyonu yapmayan araçlar sunulur:
     - `get_conversation_context`
     - `get_runtime_metrics`
     - `search_conversation_history`
     - `evaluate_expression` (güvenli özyinelemeli matematik ayrıştırıcı; `eval` kullanmaz)
2. **Yetenek ve Tur Sınırı (`server/src/llm/ollama.ts`, `server/src/service.ts`)**:
   - `tools` alanı yalnızca `answer` ve `expanded_prompt` üretiminde, `/api/show` çıktısında `"tools"` yeteneği doğrulanan modellere ve `tools_enabled !== false` iken gönderilir.
   - Araç döngüsü en fazla **`MAX_TOOL_ROUNDS = 2`** (tur başı en fazla 4 çağrı) ile sınırlandırılır; son turda `tools` gönderilmez ve model nihai doğal dil yanıtını üretmeye zorlanır.
   - Tüm araç çağrıları `model_runs.metadata.tool_trace` alanında izlenebilir şekilde kaydedilir ve sohbet arayüzünde gösterilir.
3. **Korunan Yasaklar**:
   - Dış ağ erişimi, ücretli API, rastgele shell/dosya yazma ve sınırsız otonom ajan döngüleri yasak kalmaya devam eder.
   - `CONSTRAINTS.md` v1.0 Python test paketi (`tests/test_f*.py`) korunur.

## Sonuçlar
- Model gerektiğinde sohbet bağlamını, sistem metriklerini, geçmiş mesajları ve matematiksel hesaplamaları doğrudan araç çağrısı ile doğrulayarak yanıt üretebilir.
- Kullanıcılar `P08 Gelişmiş ayarlar` üzerinden tek tıkla `tools_enabled` seçeneğini açıp kapatabilir.
