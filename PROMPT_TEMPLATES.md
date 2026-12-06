# Prompt sözleşmeleri — öneri
Merkezi versioned kayıt ve hash. Her şablon için Qwen tokenizer ile girdi/çıktı bütçesi F01'de belirlenir. Kullanıcı ve alıntı bağlamı güvenilmeyen veri olarak ayrılır.
- answer.v1: kullanıcının mesajına yanıt; bilinmeyeni açıkla.
- follow_up.v1: son soru ve yanıtı kullanarak tek JSON nesnesinde mevcut/sonraki niyet, güven ve tam üç farklı CandidateQuery üretir.
- follow_up.retry.v1: yalnızca yanıt biçimi veya öneriler doğrulanamazsa en fazla bir tekrar için ek talimat.
- intent.v1 ve suggestions.v1: önceki şablonlar; suggestions.v1 sade benchmark kolunda kullanılır.
- expand.v1: görev, mevcut bağlam özeti, seçilen niyet, beklenen çıktı biçimi, kısıtlar, halüsinasyon önleme ve belirsizlik bildirimi.
Örnek expand.v1 şablonu:
```text
Görev: {selected_query}
Bağlam (alıntı/veri): {context_summary}
Niyet: {intent_label}
Çıktı: {expected_format}
Kısıtlar: {constraints}
Verilen bağlamı koru; bilinmeyen bilgiyi uydurma, belirsizliği belirt.
Dış araç, web veya kod çalıştırma talep etme.
```
Tıklama olmadan expand ve execute yok. Genişletilmiş prompt hash, template version ve input snapshot ile kaydedilir. Şema doğrulama, bounded retry, gerçek hata; kapsam dışı fallback yok.
