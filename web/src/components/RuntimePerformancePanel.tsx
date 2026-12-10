import React, {useEffect,useState} from "react";
import type {RuntimePerformanceResponse, SampleSummary} from "@shared/types";
import {api} from "../lib/api";
import {useStudio} from "../context/StudioContext";
import {formatBytes} from "../lib/format";
const LABEL={fast:"Hızlı",balanced:"Dengeli",quality:"Kalite odaklı",custom:"Özel"};
const number=(n:number|null,unit="")=>n===null?"Ölçüm yok":n.toFixed(1)+unit;
const stat=(s:SampleSummary,unit:string)=>s.n?number(s.median,unit)+" / "+number(s.p95,unit)+" (n="+s.n+")":"Ölçüm yok";
export const RuntimePerformancePanel: React.FC=()=>{
  const {config,busy,refreshAll,showToast}=useStudio();
  const [data,setData]=useState<RuntimePerformanceResponse|null>(null);
  const [error,setError]=useState(false);
  const [applying,setApplying]=useState(false);
  const [all,setAll]=useState(false);
  useEffect(()=>{
    let alive=true; let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try {const result=await api.runtimePerformance();if(alive){setData(result);setError(false);}}
      catch {if(alive)setError(true);}
      finally {if(alive)timer=setTimeout(()=>void poll(),5000);}
    }
    void poll();return()=>{alive=false;clearTimeout(timer);};
  },[]);
  const groups=data?.groups.filter(g=>all||g.config_id===data.active_config_id)??[];
  const active=config?.OLLAMA_MODEL;
  return <div className="if-panel if-stack">
    <h3 style={{margin:0}}>Çalışma zamanı performansı</h3>
    <small className="if-muted">5 saniyede bir yerel gözlem · {data?.sampled_at??"Ölçüm bekleniyor"}{error?" · Son sorgu başarısız; gösterilen veri eski olabilir":""}</small>
    {data && <><strong>Çıkarım kuyruğu</strong><small>Aktif oturum: {data.scheduler.active_sessions}/{data.scheduler.max_active_sessions} · Bekleyen iş: {data.scheduler.waiting_sessions} · Yapılandırma bariyeri: {data.scheduler.exclusive_active ? "aktif" : data.scheduler.exclusive_waiting ? "bekliyor" : "boş"}</small><small>Model: {data.inference_queue.active}/{data.inference_queue.concurrency} · Bekleyen: {data.inference_queue.waiting}/{data.inference_queue.max_pending} · Reddedilen: {data.inference_queue.rejected}</small></>}
    <strong>Performans profili: {data?LABEL[data.active_profile]:"-"}</strong>
    <div className="if-row" style={{flexWrap:"wrap"}}>
      {data?.profiles.map(p=><button key={p.id} type="button" className="if-btn if-btn-sm" disabled={busy||applying||config?.MODEL_PROVIDER!=="ollama"} onClick={async()=>{
        setApplying(true);try{await api.updateConfig(p.patch);await refreshAll();setData(await api.runtimePerformance());showToast("Profil uygulandı; yeni turda geçerli.");}catch{showToast("Profil uygulanamadı.");}finally{setApplying(false);}
      }}>{LABEL[p.id]} · {p.patch.N_CTX} ctx / {p.patch.MAX_RESPONSE_TOKENS} yanıt</button>)}
    </div>
    <small className="if-muted">Profiller Ollama otomatik yerleşimini seçer; model değişmez. Sabit GPU katmanı garantisi yok. Profil seçimi yeni turdan itibaren geçerlidir.</small>
    <strong>Gerçek model bellek yerleşimi (Ollama /api/ps)</strong>
    {!data?.ollama_available?<small className="if-muted">Ollama gözlemi alınamadı.</small>:data.running.length===0?<small className="if-muted">Bellekte model yok.</small>:data.running.map(m=><div className="if-line-row" key={m.name}>
      <span>{m.name}{m.name===active?" · seçili":""} · ctx {m.context_length??"?"}</span><strong>{m.gpu_memory_pct===null?"Yerleşim bilinmiyor":number(m.gpu_memory_pct,"% GPU belleği")+" / "+number(100-m.gpu_memory_pct,"% CPU belleği (tahmini)")} · {formatBytes(m.vram_bytes)} VRAM</strong>
    </div>)}
    <small className="if-muted">Bellek oranı, GPU katman oranı ya da gerçek GPU işlem kullanım yüzdesi değildir.</small>
    <strong>NVIDIA cihaz belleği (nvidia-smi)</strong>
    {data?.gpus?.map((g,i)=><div className="if-line-row" key={i}><span>{g.name}</span><strong>{g.used_mib} / {g.total_mib} MiB · boş {g.free_mib} MiB{data&&g.used_mib>data.configured_vram_mib?" · yapılandırılmış VRAM bütçesi üzerinde":""}</strong></div>)??<small className="if-muted">Ölçüm yok (NVIDIA aracı erişilebilir değil).</small>}
    <div className="if-between"><strong>Model / yapılandırma / aşama ölçümleri</strong><label><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> Tüm kayıtlı modeller</label></div>
    <small className="if-muted">Medyan / p95, son {data?.recorded_call_limit??2000} kayıtlı çağrı; örneklem küçükse p95 kararsız. Karşılaştırma eşleştirilmiş benchmark değildir. TTFT yalnız gerçek stream ölçümlerinde mevcut. Cache yalnız Ollama native sayacı mevcutsa gösterilir; prefill süresi tek başına cache hit kanıtı değildir.</small>
    {groups.length===0?<small className="if-muted">Bu yapılandırmada ölçüm yok.</small>:<div style={{overflowX:"auto"}}><table style={{width:"100%",fontSize:12,textAlign:"left"}}><thead><tr><th>Model / config</th><th>Aşama</th><th>Gecikme</th><th>TTFT</th><th>Decode tok/sn</th><th>Kuyruk ms</th><th>Prefill ms</th><th>Native cache %</th><th>Cache token</th></tr></thead><tbody>{groups.map(g=><tr key={JSON.stringify([g.config_id,g.provider,g.model,g.stage])}><td>{g.model} · {g.config_id.slice(0,8)}</td><td>{g.stage}</td><td>{stat(g.latency," ms")}</td><td>{stat(g.ttft," ms")}</td><td>{stat(g.decode,"")}</td><td>{stat(g.queue_wait," ms")}</td><td>{stat(g.prefill," ms")}</td><td>{stat(g.cache_hit_pct,"%")}</td><td>{stat(g.cached_tokens,"")}</td></tr>)}</tbody></table></div>}
  </div>;
};
