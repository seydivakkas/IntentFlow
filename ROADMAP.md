# IntentFlow — F00–F12 Yol Haritası

CONSTRAINTS.md bağlayıcıdır. Fazlar implementasyon açısından sıralı ilerler; ADR 0004 ile gerçek cihaz kabulü toplu PC testine ertelendi. Önceki fazın kaynak sözleşmesi üzerine kod yazılabilir, fakat bağımlı fazların gerçek kabulü ve release ancak doğrulanmış kanıtla sıralı kapatılır. Her faz bir veya birden fazla küçük PR olabilir; GitHub PR numarası önceden atanmaz.

| Faz | Başlık | Beklenen iş |
|---|---|---|
| [F00](phases/F00.md) | Project Initialization & Scope Freeze | Kapsamı ve ajan iş akışını onaya sun. |
| [F01](phases/F01.md) | Local LLM Foundation | Gerçek Qwen3.5-2B modelini yerel çalıştır. |
| [F02](phases/F02.md) | FastAPI & SQLite Infrastructure | Yerel API ve kalıcı veri katmanını kur. |
| [F03](phases/F03.md) | Context Intelligence | Token bütçeli, oturuma bağlı ContextSnapshot üret. |
| [F04](phases/F04.md) | Intent Prediction | Mevcut ve muhtemel niyeti kapalı taksonomiyle çıkar. |
| [F05](phases/F05.md) | Next Query Generation | Tam üç farklı, uygulanabilir öneri üret. |
| [F06](phases/F06.md) | Adaptive Ranking | Üç adayı açıklanabilir şekilde sırala. |
| [F07](phases/F07.md) | Dynamic Prompt Expansion | Seçilen öneriyi tek tıklamayla genişlet ve modelde çalıştır. |
| [F08](phases/F08.md) | Behavioral Learning | Yerel, geri alınabilir sıralama adaptasyonu. |
| [F09](phases/F09.md) | Streamlit UI Integration | Gerçek backend ile tek ekranlık sohbeti bağla. |
| [F10](phases/F10.md) | End-to-End Functional Acceptance | Sekiz adımı gerçek modelle kanıtla. |
| [F11](phases/F11.md) | Benchmark & Ablation Study | Tek problem üzerindeki katkıyı ölç. |
| [F12](phases/F12.md) | IntentFlow v1.0 Release | Yalnızca tüm kapılar geçildiyse v1.0 yayınla. |

Her PR için AGENTS.md ve .github/pull_request_template.md uygulanır. F00 yalnızca dokümantasyon; F01 ilk gerçek çalışma. F12 gerçek yayın kapısıdır.
