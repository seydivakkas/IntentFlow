# IntentFlow — Yerel Araç Çağırma (Function Calling) Kullanım Rehberi

IntentFlow Studio, **ADR 0008** kapsamında Ollama `/api/chat` üzerinden **tamamen yerel, salt okunur ve sınırlı (`MAX_TOOL_ROUNDS = 2`)** araç çağırma (`tools` / `message.tool_calls`) desteğini içerir.

---

## 1. Nasıl Çalışır?

1. Kullanıcı mesajı veya genişletilmiş öneri çalıştırıldığında `Service.turn()` (`server/src/service.ts`), `tools_enabled` açık (`true`) ise `LOCAL_TOOLS` tanımlarını `OllamaAdapter.generate()` içine geçirir.
2. `OllamaAdapter.generate()` (`server/src/llm/ollama.ts`):
   - Modelin `/api/show` yeteneklerini kontrol eder; yalnızca `"tools"` destekleyen modellere (`hati-glint-sql:latest`, `qwen3.5:4b`, `gemma4:12b`, `qwen2.5:7b` vb.) `body.tools` ekler.
   - `M02` (`intent`) ve `M03` (`candidates`) aşamalarına **gönderilmez**; yalnızca `answer` ve `expanded_prompt` yanıt üretiminde aktiftir.
3. Model yanıtında `message.tool_calls` üretirse sunucu:
   - Çağrıyı izinli yerel araç listesinde (`executeLocalTool`) çalıştırır,
   - Sonucu `{ role: "tool", tool_name, content }` mesajı olarak konuşmaya ekler,
   - Nihai yanıtı üretmek için modeli tekrar çağırır (en fazla `2` tur).
4. Kullanılan araçlar `model_runs` kaydına `tool_trace` olarak yazılır ve sohbet balonunun altında (`Araçlar: ...`) görünür.

---

## 2. Yerleşik Güvenli Araçlar (`server/src/acpqe/localTools.ts`)

| Araç Adı | Ne İşe Yarar? | Örnek Tetikleyici Soru |
|---|---|---|
| `get_conversation_context` | Aktif konuşmanın bağlam stratejisi, doluluk `%` ve Context Fidelity Guard skorunu döndürür. | *"Şu anki konuşmanın bağlam doluluğu ve fidelity skoru kaç?"* |
| `get_runtime_metrics` | Aktif model, `p95` gecikme, ortalama `token/sn` ve engellenen dış ağ sayısını döndürür. | *"Sistem metriklerini ve ortalama token hızını kontrol et."* |
| `search_conversation_history` | Mevcut konuşma geçmişinde anahtar kelimeye göre arama yapar (en fazla `5` kayıt). | *"Önceki mesajlarda KPI ile ilgili ne konuştuk?"* |
| `evaluate_expression` | Matematiksel ifadeleri (`+ - * / ^ % sqrt log abs min max round pow pi e`) `eval` kullanmadan hesaplar. | *"`(4096 * 0.465) + sqrt(256)` işlemini araç kullanarak hesapla."* |

---

## 3. Açma / Kapatma ve Yapılandırma

- **Arayüzden:** `P08 Gelişmiş ayarlar → Çıkarım (Inference)` sekmesindeki **Yerel Araç Çağırma (Function Calling · ADR 0008)** anahtarını kullanın ve kaydedin.
- **API ile:**
  ```json
  PUT /v1/config
  {
    "tools_enabled": true
  }
  ```

---

## 4. Yeni Yerel Araç Nasıl Eklenir?

1. `server/src/acpqe/localTools.ts` içindeki `LOCAL_TOOLS` dizisine JSON Schema tanımını ekleyin:
   ```ts
   {
     type: "function",
     function: {
       name: "arac_adi",
       description: "Modelin ne zaman çağırması gerektiğini anlatan net açıklama.",
       parameters: {
         type: "object",
         properties: {
           param1: { type: "string", description: "Parametre açıklaması" },
         },
         required: ["param1"],
       },
     },
   }
   ```
2. Aynı dosyadaki `executeLocalTool()` `switch` bloğuna deterministik ve **dış ağsız / salt okunur** işleyiciyi ekleyin.
3. `server/tests/api.test.ts` içine yeni araç için birim/entegrasyon testi ekleyin ve `npm test` ile doğrulayın.
4. **Güvenlik Kuralı:** Araç işleyicileri kesinlikle dış ağ çağrısı yapmamalı, shell komutu çalıştırmamalı veya kullanıcı onayı olmadan diskte dosya değiştirmemelidir.
