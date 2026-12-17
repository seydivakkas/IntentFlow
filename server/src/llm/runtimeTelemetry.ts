import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GpuObservation, RunningModelObservation, RuntimeResources } from "../../../shared/types.js";

function numberOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}
export function parseRunningModels(data: unknown): RunningModelObservation[] {
  if (!data || typeof data !== "object" || !Array.isArray((data as Record<string,unknown>).models)) return [];
  return ((data as Record<string,unknown>).models as unknown[]).flatMap(item=>{
    if (!item || typeof item !== "object") return [];
    const m = item as Record<string,unknown>;
    const name = typeof m.name === "string" ? m.name : typeof m.model === "string" ? m.model : "";
    if (!name) return [];
    const size = numberOrNull(m.size), vram = numberOrNull(m.size_vram);
    return [{name,size_bytes:size,vram_bytes:vram,gpu_memory_pct:size !== null && size > 0 && vram !== null && vram <= size ? 100*vram/size : null,context_length:numberOrNull(m.context_length)}];
  });
}
export function parseNvidiaSmi(stdout: string): GpuObservation[] {
  return stdout.trim().split(/\r?\n/).flatMap(line=>{
    const parts=line.split(",").map(x=>x.trim());
    if (![4,5].includes(parts.length) || !parts[0] || parts.slice(1,4).some(v=>!/^\d+(?:\.\d+)?$/.test(v))) return [];
    const [total,used,free]=parts.slice(1,4).map(Number);
    if (total<=0 || used>total || free>total) return [];
    const util=parts[4]!==undefined&&/^\d+(?:\.\d+)?$/.test(parts[4])?Number(parts[4]):null;
    return [{name:parts[0],total_mib:total,used_mib:used,free_mib:free,...(parts.length===5?{utilization_pct:util!==null&&util<=100?util:null}:{})}];
  });
}
const run = promisify(execFile);
let cache: {at:number; value:GpuObservation[] | null} | null = null;
let pending: Promise<GpuObservation[] | null> | null = null;
export function sampleNvidia(): Promise<GpuObservation[] | null> {
  if (cache && Date.now()-cache.at < 3000) return Promise.resolve(cache.value);
  if (pending) return pending;
  pending = (async()=>{
    let value: GpuObservation[] | null = null;
    try {
      const options={timeout:2000,maxBuffer:65536,windowsHide:true};
      let result;
      try{result=await run("nvidia-smi",["--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu","--format=csv,noheader,nounits"],options);}
      catch(err){if((err as NodeJS.ErrnoException).code==="ENOENT")throw err;result=await run("nvidia-smi",["--query-gpu=name,memory.total,memory.used,memory.free","--format=csv,noheader,nounits"],options);}
      const parsed=parseNvidiaSmi(result.stdout);
      if (parsed.length) value=parsed;
    } catch { /* no NVIDIA driver/CLI, unavailable rather than fabricated */ }
    cache={at:Date.now(),value};
    return value;
  })().finally(()=>{pending=null;});
  return pending;
}

export function cpuPercent(before:{total:number;idle:number},after:{total:number;idle:number}):number|null{
 const total=after.total-before.total,idle=after.idle-before.idle;
 return total>0&&idle>=0&&idle<=total?100*(total-idle)/total:null;
}
function cpuTimes(){return os.cpus().reduce((a,c)=>({idle:a.idle+c.times.idle,total:a.total+Object.values(c.times).reduce((x,y)=>x+y,0)}),{idle:0,total:0});}
let previousCpu=cpuTimes(), previousAt=performance.now(), previousPct:number|null=null;
export async function sampleResources():Promise<RuntimeResources>{
 const now=performance.now();
 if(now-previousAt>=500){const current=cpuTimes();previousPct=cpuPercent(previousCpu,current);previousCpu=current;previousAt=now;}
 const gpus=await sampleNvidia();
 return {sampled_at:new Date().toISOString(),host_cpu_pct:previousPct,host_ram_total_bytes:os.totalmem(),host_ram_free_bytes:os.freemem(),node_rss_bytes:process.memoryUsage().rss,gpus};
}
