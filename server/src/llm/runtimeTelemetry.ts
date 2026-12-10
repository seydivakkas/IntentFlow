import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GpuObservation, RunningModelObservation } from "../../../shared/types.js";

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
    if (parts.length !== 4 || !parts[0] || parts.slice(1).some(v=>!/^\d+(?:\.\d+)?$/.test(v))) return [];
    const [total,used,free]=parts.slice(1).map(Number);
    if (total<=0 || used>total || free>total) return [];
    return [{name:parts[0],total_mib:total,used_mib:used,free_mib:free}];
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
      const result=await run("nvidia-smi",["--query-gpu=name,memory.total,memory.used,memory.free","--format=csv,noheader,nounits"],{timeout:2000,maxBuffer:65536,windowsHide:true});
      const parsed=parseNvidiaSmi(result.stdout);
      if (parsed.length) value=parsed;
    } catch { /* no NVIDIA driver/CLI, unavailable rather than fabricated */ }
    cache={at:Date.now(),value};
    return value;
  })().finally(()=>{pending=null;});
  return pending;
}
