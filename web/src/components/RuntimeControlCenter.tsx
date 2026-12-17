import React,{useEffect,useState} from "react";
import type {InferenceState,RuntimeDiagnostics,RuntimeJobKind} from "@shared/types";
import {api,LocalApiError} from "../lib/api";
import {formatBytes} from "../lib/format";
import {useStudio} from "../context/StudioContext";

const TERMINAL=new Set<InferenceState>(["completed","cancelled","timed_out","failed","interrupted"]);
const KIND:Record<RuntimeJobKind,string>={chat:"Sohbet",suggestion_execute:"Öneri çalıştırma",suggestion_refresh:"Öneri yenileme",image:"Görsel üretimi",speech:"Ses transkripsiyonu"};
const STATE:Record<InferenceState,string>={queued:"Oturum kuyruğu",preparing:"Hazırlanıyor",waiting_model:"Model kuyruğu",generating_answer:"Çıkarım çalışıyor",answer_committed:"Yanıt kaydedildi",generating_suggestions:"Öneriler üretiliyor",completed:"Tamamlandı",cancelled:"İptal edildi",timed_out:"Zaman aşımı",failed:"Başarısız",interrupted:"Kesintiye uğradı"};
const REASONS:Record<string,string>={INFERENCE_CANCELLED:"İptal isteği işlendi.",INFERENCE_TIMEOUT:"İşlem veya model çağrısının zaman sınırı aşıldı.",INFERENCE_INTERRUPTED:"Önceki süreç tamamlanmadan kapandı.",SERVER_SHUTTING_DOWN:"Sunucu yeni iş kabul etmiyor.",OLLAMA_UNAVAILABLE:"Yerel Ollama bağlantısı veya yanıtı alınamadı.",OLLAMA_STREAM_INCOMPLETE:"Ollama akışı tamamlanmadan kesildi.",OLLAMA_API_ERROR:"Yerel Ollama isteği hata döndürdü.",SESSION_QUEUE_FULL:"Oturum kuyruğunda yer kalmadı.",INFERENCE_QUEUE_FULL:"Model kuyruğunda yer kalmadı.",PROMPT_TOKEN_LIMIT:"Bağlam/token bütçesi aşıldı.",ANALYSIS_PERSIST_FAILED:"Ana yanıt korundu; analiz kaydı tamamlanamadı.",LOCAL_PIPELINE_ERROR:"Yerel işlem hata verdi; ayrıntılı neden doğrulanamadı."};
const pct=(n:number|null|undefined)=>n==null?"Ölçüm yok":n.toFixed(1)+"%";
export const RuntimeControlCenter:React.FC=()=>{
 const {showToast}=useStudio();
 const [data,setData]=useState<RuntimeDiagnostics|null>(null);
 const [stale,setStale]=useState(false);
 const [filter,setFilter]=useState("active");
 const [kind,setKind]=useState("all");
 const [selected,setSelected]=useState<string|null>(null);
 const [pending,setPending]=useState<string[]>([]);
 const [exporting,setExporting]=useState(false);
 useEffect(()=>{
  let mounted=true;let timer:ReturnType<typeof setTimeout>;
  async function poll(){try{const response=await api.diagnostics();if(mounted){setData(response);setStale(false);}}catch{if(mounted)setStale(true);}finally{if(mounted)timer=setTimeout(()=>void poll(),2500);}}
  void poll();return()=>{mounted=false;clearTimeout(timer);};
 },[]);
 const jobs=data?.jobs??[];
 const active=jobs.filter(j=>!TERMINAL.has(j.state));
 const visible=jobs.filter(j=>(kind==="all"||j.kind===kind)&&(filter==="all"||(filter==="active"?!TERMINAL.has(j.state):j.error_code!==null))).slice(0,100);
 const selection=jobs.find(j=>j.id===selected);
 const events=(data?.events??[]).filter(e=>selected===null||e.job_id===selected).slice(0,100);
 const resources=data?.resources;
 const exportFile=async(format:"json"|"csv")=>{setExporting(true);try{await api.exportDiagnostics(format);}catch{showToast("Teşhis dosyası alınamadı.");}finally{setExporting(false);}};
 const cancel=async(id:string)=>{
  setPending(old=>[...old,id]);
  try{const job=await api.cancelJob(id);setData(old=>old?{...old,jobs:old.jobs.map(j=>j.id===id?job:j)}:old);showToast(job.cancel_requested?"İptal isteği iletildi. Son durum zaman çizelgesinde.":"İş zaten sonlanmış.");}
  catch(err){showToast("İptal iletilemedi: "+(err instanceof LocalApiError?err.code:"LOCAL_API_ERROR"));}
  finally{setPending(old=>old.filter(x=>x!==id));}
 };
 return <div className="if-panel if-stack">
  <div className="if-between"><h2 style={{margin:0}}>Çalışma Zamanı Kontrol Merkezi</h2><small className="if-muted">2,5 sn aralıkla sorgulanır</small></div>
  <small className="if-muted">{data?.sampled_at??"Veri bekleniyor"}{stale?" · Son sorgu başarısız; veri eski olabilir":""}</small>
  {data?.registry_degraded&&<div className="if-alert-danger">Kalıcı görev kaydı yazılamadı. Bazı geçmiş olaylar eksik olabilir.</div>}
  <div className="if-tiles">
   <div className="if-tile"><div className="if-tile-label">Aktif görevler</div><div className="if-tile-val">{data?active.length:"—"}</div></div>
   <div className="if-tile"><div className="if-tile-label">Model kuyruğu</div><div className="if-tile-val">{data?data.queue.waiting+"/"+data.queue.max_pending:"—"}</div></div>
   <div className="if-tile"><div className="if-tile-label">Ana makine CPU</div><div className="if-tile-val">{pct(resources?.host_cpu_pct)}</div></div>
   <div className="if-tile"><div className="if-tile-label">Ana makine RAM</div><div className="if-tile-val">{resources?formatBytes(resources.host_ram_total_bytes-resources.host_ram_free_bytes):"—"}</div><small>{resources?"Toplam "+formatBytes(resources.host_ram_total_bytes):""}</small></div>
  </div>
  <small className="if-muted">Node.js RSS: {formatBytes(resources?.node_rss_bytes)} · CPU/RAM sistem geneli, RSS yalnız sunucu süreci. GPU örneği en fazla 3 saniye önbellekli olabilir.</small>
  <strong>GPU ve VRAM</strong>
  {resources?.gpus?.length?resources.gpus.map((g,i)=><div className="if-line-row" key={i}><span>{g.name}</span><strong>GPU {pct(g.utilization_pct)} · VRAM {g.used_mib}/{g.total_mib} MiB</strong></div>):<small className="if-muted">NVIDIA ölçümü alınamadı.</small>}
  <div className="if-between"><strong>Görev kayıtları ve kuyruk yönetimi</strong><div className="if-row" style={{flexWrap:"wrap"}}><select aria-label="Durum filtresi" value={filter} onChange={e=>setFilter(e.target.value)}><option value="active">Aktif</option><option value="all">Tümü</option><option value="errors">Hatalar / iptal</option></select><select aria-label="Görev türü" value={kind} onChange={e=>setKind(e.target.value)}><option value="all">Tüm türler</option>{Object.entries(KIND).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div></div>
  <small className="if-muted">Son {data?.retention_terminal_jobs??1000} terminal görev saklanır; burada filtrelenen en fazla 100 kayıt gösterilir. Kuyruk sırası değiştirilemez.</small>
  {!data?<small>Veri bekleniyor.</small>:visible.length===0?<small>Filtreye uyan görev yok.</small>:<div style={{overflowX:"auto"}}><table style={{width:"100%",fontSize:12,textAlign:"left"}}><thead><tr><th>Görev</th><th>Durum</th><th>Güncelleme</th><th>Hata kodu</th><th>İşlem</th></tr></thead><tbody>{visible.map(j=><tr key={j.id}><td><button type="button" className="if-btn if-btn-xs" onClick={()=>setSelected(j.id)}>{KIND[j.kind]} · {j.id.slice(0,8)}</button></td><td>{STATE[j.state]}{j.cancel_requested&&!TERMINAL.has(j.state)?" · iptal bekleniyor":""}</td><td>{j.updated_at}</td><td>{j.error_code??"—"}</td><td>{!TERMINAL.has(j.state)&&<button type="button" className="if-btn if-btn-xs" disabled={stale||j.cancel_requested||pending.includes(j.id)} onClick={()=>void cancel(j.id)}>İptal et</button>}</td></tr>)}</tbody></table></div>}
  <div className="if-between"><strong>Olay zaman çizelgesi</strong><button type="button" className="if-btn if-btn-xs" onClick={()=>setSelected(null)}>Tüm olaylar</button></div>
  {selection&&<small>{KIND[selection.kind]} · {selection.id} · {selection.error_code?(REASONS[selection.error_code]??"Bu hata kodunun ayrıntılı nedeni doğrulanamadı."):"Hata kaydı yok."}</small>}
  {events.length===0?<small className="if-muted">Gösterilecek olay yok.</small>:<div style={{maxHeight:300,overflow:"auto"}}>{events.map(e=><div className="if-line-row" key={e.id}><small>{e.at} · {e.job_id.slice(0,8)}</small><span>{STATE[e.state]}{e.cancel_requested?" · iptal sinyali":""}{e.error_code?" · "+e.error_code:""}</span></div>)}</div>}
  <div className="if-between"><strong>Yerel teşhis dışa aktarımı</strong><div className="if-row"><button type="button" className="if-btn if-btn-sm" disabled={exporting} onClick={()=>void exportFile("json")}>JSON indir</button><button type="button" className="if-btn if-btn-sm" disabled={exporting} onClick={()=>void exportFile("csv")}>Olay CSV indir</button></div></div>
  <small className="if-muted">JSON: görevler, son 5.000 olay, kaynak örneği ve kuyruk. CSV: olay zaman çizelgesi. Prompt, yanıt, görsel, ses ve girdi hash değerleri dahil edilmez.</small>
 </div>;
};
