"""Single local Streamlit chat: real API responses, never fake suggestion cards."""
import os
import json
from uuid import uuid4
from pathlib import Path
import streamlit as st
from backend.client import Client, LocalAPIError
from llm.config import Settings
from frontend.context_settings import render_settings, render_evidence, selected_policy

st.set_page_config(page_title="ACPQE-2B · IntentFlow",layout="centered")
st.title("IntentFlow")
st.caption("ACPQE-2B · Qwen3.5-2B · Yerel sohbet ve takip sorguları")
st.info("Veriler cihazında kalır. Öğrenme yalnız açık izinle yerel öneri sıralamasını değiştirir; model eğitilmez.")
config=Settings.load(Path(os.environ["INTENTFLOW_CONFIG"]))
api=Client(config.BIND_PORT)
if "cid" not in st.session_state:
    st.session_state.cid=None
if "pending" not in st.session_state:
    st.session_state.pending=None


def submit(method,path,body):
    st.session_state.pending={"method":method,"path":path,"body":body}
    send_pending()


def send_pending():
    pending=st.session_state.pending
    if pending is None:
        return
    try:
        with st.spinner("Yerel Qwen3.5-2B çalışıyor..."):
            api.call(pending["method"],pending["path"],pending["body"])
        st.session_state.pending=None
        st.rerun()
    except LocalAPIError as exc:
        st.error(str(exc))


try:
    api.call("GET","/v1/health")
    conversations=api.call("GET","/v1/conversations")
except LocalAPIError as exc:
    st.error("Yerel API erişilemiyor: "+str(exc))
    st.stop()

with st.sidebar:
    render_settings(disabled=st.session_state.pending is not None)
    st.subheader("Konuşmalar")
    consent=st.checkbox("Yeni konuşmada davranışsal öğrenmeye izin ver",value=False)
    if st.button("Yeni konuşma",disabled=st.session_state.pending is not None):
        try:
            new=api.call("POST","/v1/conversations",{"consent":consent})
            st.session_state.cid=new["id"]
            st.rerun()
        except LocalAPIError as exc:
            st.error(str(exc))
    choices=[c["id"] for c in conversations]
    if st.session_state.cid not in choices:
        st.session_state.cid=choices[0] if choices else None
    if choices:
        chosen=st.selectbox("Konuşmayı aç",choices,index=choices.index(st.session_state.cid),
                             format_func=lambda v:v[:8],disabled=st.session_state.pending is not None)
        if chosen!=st.session_state.cid:
            st.session_state.cid=chosen
            st.rerun()

cid=st.session_state.cid
if cid is None:
    st.write("Başlamak için yeni bir konuşma oluştur.")
    st.stop()

try:
    data=api.call("GET",f"/v1/conversations/{cid}")
except LocalAPIError as exc:
    st.error(str(exc))
    st.stop()

with st.sidebar:
    enabled=bool(data["conversation"]["consent"])
    st.caption("Öğrenme: "+("Açık" if enabled else "Kapalı"))
    if st.button("Sıralama öğrenmesini sıfırla",disabled=st.session_state.pending is not None):
        submit("POST",f"/v1/conversations/{cid}/learning/reset",{"consent":enabled})
    if st.button("Öğrenmeyi "+("kapat" if enabled else "aç"),disabled=st.session_state.pending is not None):
        submit("POST",f"/v1/conversations/{cid}/learning/reset",{"consent":not enabled})
    st.caption("Sıfırlama yeni öğrenme dönemi başlatır; eski olaylar dışa aktarılabilir. Silme tüm konuşmayı kaldırır.")
    if st.button("Dışa aktarımı hazırla"):
        try:
            exported=api.call("GET",f"/v1/conversations/{cid}/export")
            st.download_button("Yerel JSON indir",json.dumps(exported,ensure_ascii=False,indent=2),
                               file_name="intentflow-conversation.json",mime="application/json")
        except LocalAPIError as exc:
            st.error(str(exc))
    confirm=st.checkbox("Bu konuşmayı ve bağlı verileri silmeyi onayla",key="delete_"+cid)
    if st.button("Konuşmayı sil",disabled=not confirm or st.session_state.pending is not None):
        try:
            api.call("DELETE",f"/v1/conversations/{cid}")
            st.session_state.cid=None
            st.rerun()
        except LocalAPIError as exc:
            st.error(str(exc))

for row in data["messages"]:
    with st.chat_message(row["role"]):
        # Plain text prevents model-produced markdown URLs/images from loading resources.
        st.text(row["content"])

latest=data["latest"]
render_evidence(latest)
busy=st.session_state.pending is not None
if latest:
    if latest["expanded_prompt"]:
        with st.expander("Çalıştırılan genişletilmiş prompt"):
            st.text(latest["expanded_prompt"]["text"])
            st.caption(f"Şablon: {latest['expanded_prompt']['template_version']} · Token: {latest['expanded_prompt']['token_count']}")
    if latest["status"]=="complete" and len(latest["suggestions"])==3:
        st.subheader("Sonraki adımlar")
        for card in latest["suggestions"]:
            left,right=st.columns([5,1])
            with left:
                if st.button(card["label"],key="card_"+card["id"],use_container_width=True,disabled=busy):
                    submit("POST",f"/v1/conversations/{cid}/suggestions/{card['id']}/execute",{"request_key":uuid4().hex,"context_policy":selected_policy()})
            with right:
                st.caption(f"{card['score']:.2f}")
            if enabled:
                c1,c2=st.columns(2)
                if c1.button("Uygun",key="like_"+card["id"],disabled=busy):
                    submit("POST","/v1/feedback",{"conversation_id":cid,"suggestion_id":card["id"],"rating":1})
                if c2.button("Uygun değil",key="dislike_"+card["id"],disabled=busy):
                    submit("POST","/v1/feedback",{"conversation_id":cid,"suggestion_id":card["id"],"rating":-1})
        with st.expander("Öneri ve model izleri"):
            st.json({"suggestions":latest["suggestions"],"model_runs":latest["model_runs"]})
    elif latest["status"]=="suggestions_failed":
        st.warning("Yanıt kaydedildi ancak üç geçerli takip önerisi üretilemedi: "+str(latest["error_code"]))

if busy:
    st.warning("Önceki isteğin sonucu kesinleşmedi. Aynı istek kimliğiyle yeniden dene veya konuşmayı yenile.")
    if st.button("Bekleyen isteği yeniden dene"):
        send_pending()
    if st.button("Bekleyen isteği bırak ve yenile"):
        st.session_state.pending=None
        st.rerun()
query=st.chat_input("Qwen3.5-2B'ye sorun...",disabled=busy)
if query:
    submit("POST",f"/v1/conversations/{cid}/messages",{"query":query,"request_key":uuid4().hex,"context_policy":selected_policy()})
