"""Reusable Streamlit context settings and evidence panel (also for Studio P08)."""
import streamlit as st
from acpqe.context_policy import ContextPolicy


def selected_policy():
    return st.session_state.get("context_policy_applied", ContextPolicy().as_dict())


STRATEGY_LABELS = {"fast":"Hızlı", "balanced":"Dengeli",
                   "fidelity":"Bilgi koruma odaklı", "custom":"Özel"}
STRATEGY_DESCRIPTIONS = {
    "fast":"Küçük bağlam hedefi, son cevap önceliği ve kısa geçmiş. Hız kazanımı henüz ölçülmedi.",
    "balanced":"Orta token sınırı; son cevap ile ilgili geçmiş arasında denge hedefler.",
    "fidelity":"En geniş izinli paket ve geçmiş önceliği. Anlamsal korunum garantisi değildir.",
    "custom":"Bütçe ve geçmiş sınırlarını kendin belirle.",
}


def render_settings(disabled=False):
    current = selected_policy()
    revision = st.session_state.get("context_strategy_revision", 0)
    active_name = current.get("strategy")
    options = ["fast", "balanced", "fidelity", "custom"]
    with st.expander("Bağlam stratejisi, bütçe ve korunum", expanded=False):
        st.caption("Takip analizi için geçerlidir; ilk cevap üretiminin bütçesi değişmez.")
        st.caption("Aktif: " + STRATEGY_LABELS.get(active_name, "Önceki / özel ayar")
                   + f" · {current['min_tokens']}–{current['max_tokens']} token")
        strategy = st.selectbox("Sıkıştırma profili", options,
            index=options.index(active_name) if active_name in options else 3,
            format_func=lambda name: STRATEGY_LABELS[name],
            key=f"context_strategy_choice_{revision}", disabled=disabled)
        st.caption(STRATEGY_DESCRIPTIONS[strategy])
        preset = ContextPolicy.from_strategy(strategy) if strategy != "custom" else None
        with st.form(f"context_budget_form_{revision}_{strategy}"):
            if preset is not None:
                mode, minimum, maximum = preset.mode, preset.min_tokens, preset.max_tokens
                priority, count = preset.priority, preset.history_messages
                a,b = st.columns(2)
                a.metric("Üst sınır", maximum)
                b.metric("Geçmiş mesaj", count)
                st.write("Bütçe: " + ("Adaptif" if mode == "adaptive" else "Sabit")
                         + (" · Alt hedef: " + str(minimum) if mode == "adaptive" else ""))
                st.write("Öncelik: " + ("Son cevap" if priority == "answer" else "Geçmiş"))
                st.caption("Hazır profil değerleri sabittir. Değiştirmek için Özel profil seç.")
            else:
                mode = st.radio("Bütçe modu", ["fixed", "adaptive"],
                                index=["fixed", "adaptive"].index(current["mode"]),
                                format_func=lambda v: {"fixed":"Sabit","adaptive":"Otomatik"}[v],
                                horizontal=True, disabled=disabled)
                maximum = st.number_input("Üst sınır (token)", 128, 1200,
                                          current["max_tokens"], step=1, disabled=disabled)
                minimum = st.number_input("Alt hedef (otomatik mod)", 128, 1200,
                                          current["min_tokens"], step=1, disabled=disabled)
                priority = st.radio("Ek bağlam önceliği", ["answer", "history"],
                                    index=["answer","history"].index(current["priority"]),
                                    format_func=lambda v: {"answer":"Son cevap","history":"Geçmiş"}[v],
                                    horizontal=True, disabled=disabled)
                count = st.slider("En fazla geçmiş mesaj", 0, 12, current["history_messages"],
                                  disabled=disabled)
            st.caption("Kısıt koruma ve tam inference bütçe denetimi tüm profillerde zorunludur.")
            apply = st.form_submit_button("Profili uygula", disabled=disabled)
            reset = st.form_submit_button("Varsayılana dön", disabled=disabled)
        if apply:
            try:
                p = preset or ContextPolicy(mode, int(minimum), int(maximum), priority, count,
                                            strategy="custom")
                st.session_state.context_policy_applied = p.as_dict()
                st.session_state.context_strategy_revision = revision + 1
                st.rerun()
            except ValueError:
                st.error("Alt hedef üst sınırı aşamaz. 128–1200 token aralığını kullan.")
        if reset:
            st.session_state.context_policy_applied = ContextPolicy().as_dict()
            st.session_state.context_strategy_revision = revision + 1
            st.rerun()
        st.caption("Seçim, Uygula düğmesinden sonra bu oturumdaki yeni turlara gönderilir. "
                   "Eski kayıtlar ve model ayarları değişmez.")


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
            policy = allocation["policy"]
            st.caption("Bu turdaki kayıtlı profil: " + STRATEGY_LABELS.get(policy.get("strategy"), "Önceki / özel ayar")
                       + " · " + policy["mode"])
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
