"""Reusable Streamlit context settings and evidence panel (also for Studio P08)."""
import streamlit as st
from acpqe.context_policy import ContextPolicy


def selected_policy():
    return st.session_state.get("context_policy_applied", ContextPolicy().as_dict())


def render_settings(disabled=False):
    current = selected_policy()
    with st.expander("Bağlam bütçesi ve korunum", expanded=False):
        st.caption("İkinci LLM çağrısına gönderilecek bağlam için. İlk yanıtın bütçesi değişmez.")
        st.caption("Aktif: " + ("Otomatik" if current["mode"] == "adaptive" else "Sabit")
                   + f" · {current['min_tokens']}–{current['max_tokens']} token")
        with st.form("context_budget_form"):
            mode = st.radio("Bütçe modu", ["fixed", "adaptive"],
                            index=["fixed", "adaptive"].index(current["mode"]),
                            format_func=lambda v: {"fixed":"Sabit","adaptive":"Otomatik"}[v],
                            horizontal=True, disabled=disabled)
            maximum = st.number_input("Üst sınır (token)", 128, 1200,
                                      current["max_tokens"], step=32, disabled=disabled)
            minimum = st.number_input("Alt hedef (otomatik mod)", 128, 1200,
                                      current["min_tokens"], step=32, disabled=disabled)
            priority = st.radio("Ek bağlam önceliği", ["answer", "history"],
                                index=["answer","history"].index(current["priority"]),
                                format_func=lambda v: {"answer":"Son cevap","history":"Geçmiş"}[v],
                                horizontal=True, disabled=disabled)
            count = st.slider("En fazla geçmiş mesaj", 0, 12, current["history_messages"],
                              disabled=disabled)
            st.caption("Kısıt koruma ve tam inference bütçe denetimi zorunludur; kapatılamaz.")
            apply = st.form_submit_button("Uygula", disabled=disabled)
            reset = st.form_submit_button("Varsayılana dön", disabled=disabled)
        if apply:
            try:
                p = ContextPolicy(mode, int(minimum), int(maximum), priority, count)
                st.session_state.context_policy_applied = p.as_dict()
                st.rerun()
            except ValueError:
                st.error("Alt hedef üst sınırı aşamaz. 128–1200 token aralığını kullan.")
        if reset:
            st.session_state.context_policy_applied = ContextPolicy().as_dict()
            st.rerun()
        st.caption("Ayarlar bu tarayıcı oturumunda saklanır ve sonraki yeni tura uygulanır. "
                   "Kaydedilmiş eski bağlamlar değiştirilmez.")


def render_evidence(latest):
    if not latest:
        return
    evidence = latest.get("context_fidelity")
    with st.expander("Bağlam bütçesi ve korunum raporu", expanded=False):
        if not evidence:
            st.info("Bu tur için korunum kaydı yok. Eski veya başarısız tur olabilir.")
            return
        allocation = evidence.get("allocation")
        if allocation:
            st.caption("Bu turdaki kayıtlı politika: " + allocation["policy"]["mode"])
            a,b,c = st.columns(3)
            a.metric("Hedef bütçe", allocation["target_tokens"])
            b.metric("Uygulanan üst sınır", allocation["effective_cap"])
            c.metric("Paket", evidence["packed_context_tokens"])
            cap = allocation["effective_cap"]
            if cap > 0:
                st.progress(min(1.0, evidence["packed_context_tokens"]/cap))
        else:
            st.metric("Paket tokenı", evidence["packed_context_tokens"])
        a,b = st.columns(2)
        a.metric("İlk tur metin tokenı", evidence["original_turn_tokens"])
        b.metric("Token farkı", evidence["token_delta"])
        recall = evidence.get("constraint_recall")
        st.write("Tespit edilen kısıt korunumu: " + ("Kısıt tespit edilmedi" if recall is None else
            f"%{100*recall:.1f} ({evidence['constraints_retained']}/{evidence['constraints_detected']})"))
        if not evidence.get("first_query_unit_retained"):
            st.warning("İlk görev cümlesi tam korunmamış; anlamsal inceleme gerekli.")
        st.caption("Metinsel ölçüm; modelin kısıtlara uyduğunu veya anlamsal doğruluğu kanıtlamaz.")
        st.json({k:v for k,v in evidence.items() if k not in ("protected_hash","summary_hash")})
