import { describe,it,expect } from "vitest";
import { SessionScheduler, InferenceQueue } from "../src/llm/inferenceQueue.js";
import { cacheMetrics } from "../src/llm/prefixCache.js";
import { jointSystem } from "../src/acpqe/followUp.js";
function gate(){let release!:()=>void;const promise=new Promise<void>(r=>{release=r;});return {promise,release};}
const tick=()=>new Promise<void>(r=>setImmediate(r));
describe("session and inference scheduling",()=>{
  it("serializes one session, permits another, and makes config change a fair barrier",async()=>{
    const q=new SessionScheduler(2,8), a=gate(), b=gate(), c=gate(), order:string[]=[];
    const a1=q.runSession("A",async()=>{order.push("A1");await a.promise;});
    const a2=q.runSession("A",async()=>{order.push("A2");await c.promise;});
    const b1=q.runSession("B",async()=>{order.push("B1");await b.promise;});
    const config=q.runExclusive(()=>{order.push("config");});
    const after=q.runSession("C",()=>{order.push("C");});
    await tick();expect(order).toEqual(["A1","B1"]);
    a.release();await tick();expect(order).toEqual(["A1","B1","A2"]);
    b.release();await tick();expect(order).not.toContain("config");
    c.release();await Promise.all([a1,a2,b1,config,after]);await tick();
    expect(order).toEqual(["A1","B1","A2","config","C"]);expect(q.stats.active_sessions).toBe(0);
  });
  it("bounds pending work and releases model slot after failure",async()=>{
    const q=new InferenceQueue(1), a=gate(), order:string[]=[];
    const one=q.run(async()=>{order.push("one");await a.promise;throw Error("FAIL");});
    const rejected=expect(one).rejects.toThrow("FAIL");
    const two=q.run(wait=>{expect(wait).toBeGreaterThanOrEqual(0);order.push("two");return 2;});
    await expect(q.run(()=>3)).rejects.toThrow("INFERENCE_QUEUE_FULL");
    await tick();expect(order).toEqual(["one"]);a.release();
    await rejected;expect(await two).toBe(2);await tick();
    expect(q.stats).toMatchObject({active:0,waiting:0,completed:1,failed:1,rejected:1});
  });
  it("bounds session queue and clears idle session keys",async()=>{
    const q=new SessionScheduler(1,1),a=gate();
    const one=q.runSession("A",()=>a.promise);const two=q.runSession("A",()=>1);
    await expect(q.runSession("B",()=>2)).rejects.toThrow("SESSION_QUEUE_FULL");
    a.release();await Promise.all([one,two]);await tick();expect(q.stats.active_sessions).toBe(0);
  });
});
describe("native prompt cache observations",()=>{
  it("keeps missing and invalid counts unknown, zero distinct from unknown",()=>{
    expect(cacheMetrics({prompt_eval_count:100})).toMatchObject({ollama_cache_counter_available:false,ollama_prompt_cached_tokens:null});
    expect(cacheMetrics({prompt_eval_count:100,prompt_eval_cached_count:0})).toMatchObject({ollama_cache_counter_available:true,ollama_prompt_cache_hit_pct:0});
    expect(cacheMetrics({prompt_eval_count:100,prompt_eval_cached_count:75})).toMatchObject({ollama_prompt_cached_tokens:75,ollama_prompt_uncached_tokens:25,ollama_prompt_cache_hit_pct:75});
    expect(cacheMetrics({prompt_eval_count:10,prompt_eval_cached_count:11})).toMatchObject({ollama_prompt_cached_tokens:null});
  });
  it("keeps the invariant system prefix unchanged across count, style and retry",()=>{
    const a=jointSystem(3,"Dengeli",false),b=jointSystem(5,"Akademik",true);
    expect(a.slice(0,a.indexOf("TAM 3"))).toBe(b.slice(0,b.indexOf("TAM 5")));
    expect(a.startsWith("follow_up.v2\n")).toBe(true);
  });
});
