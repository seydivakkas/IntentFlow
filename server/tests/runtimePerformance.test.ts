import {describe,it,expect} from "vitest";
import path from "node:path";
import {buildDefaultRuntimeConfig,loadBaseSettings,mergeValidatedConfig} from "../src/config.js";
import {PROFILES,activeProfile,outputBudget,performanceGroups,summarize} from "../src/llm/performanceProfiles.js";
import {parseNvidiaSmi,parseRunningModels} from "../src/llm/runtimeTelemetry.js";
const base=buildDefaultRuntimeConfig(loadBaseSettings(path.resolve(__dirname,"../../config.example.json")));
describe("runtime profiles",()=>{
  it("all presets pass real validator and select auto, not fixed layers",()=>{
    for(const p of PROFILES){
      const cfg=mergeValidatedConfig(base,{MODEL_PROVIDER:"ollama",OLLAMA_MODEL:"qwen3.5:2b",...p.patch});
      expect(activeProfile(cfg)).toBe(p.id);
      expect(cfg.N_GPU_LAYERS).toBe(-1);
      expect(cfg.MAX_CONTEXT_TOKENS+cfg.MAX_RESPONSE_TOKENS).toBeLessThanOrEqual(cfg.N_CTX);
      expect(activeProfile({...cfg,N_GPU_LAYERS:24})).toBe("custom");
    }
  });
  it("enforces estimated text budget and leaves image budget explicit",()=>{
    const cfg=mergeValidatedConfig(base,{MODEL_PROVIDER:"ollama",OLLAMA_MODEL:"qwen3.5:2b",...PROFILES[0].patch});
    const tokenize=(s:string)=>Array(s.length).fill(0);
    expect(outputBudget(cfg,"answer",[{role:"user",content:"short"}],tokenize).limit).toBe(512);
    expect(()=>outputBudget(cfg,"answer",[{role:"user",content:"a".repeat(3000)}],tokenize)).toThrow("PROMPT_TOKEN_LIMIT");
    expect(outputBudget(cfg,"answer",[{role:"user",content:"short",images:["image"]}],tokenize).estimated).toBeNull();
  });
  it("separates models/configs and missing TTFT",()=>{
    const m=(model:string,latency_ms:number)=>JSON.stringify({model,provider:"ollama",latency_ms});
    const g=performanceGroups([{config_id:"a",stage:"answer",metadata:m("2b",10)},{config_id:"a",stage:"answer",metadata:m("2b",30)},{config_id:"b",stage:"answer",metadata:m("4b",50)}]);
    expect(g).toHaveLength(2);expect(g[0].latency).toEqual({n:2,median:20,p95:30});expect(g[0].ttft.n).toBe(0);
    expect(summarize([]).p95).toBeNull();
  });
});
describe("observed GPU data",()=>{
  it("parses memory, not layer count, and preserves unknowns",()=>{
    expect(parseRunningModels({models:[{name:"qwen",size:100,size_vram:75,context_length:4096},{name:"unknown",size:100}]})).toMatchObject([{gpu_memory_pct:75,context_length:4096},{gpu_memory_pct:null,vram_bytes:null}]);
    expect(parseNvidiaSmi("NVIDIA RTX 4070, 8192, 4959, 3233\n")).toEqual([{name:"NVIDIA RTX 4070",total_mib:8192,used_mib:4959,free_mib:3233}]);
    expect(parseNvidiaSmi("NVIDIA, N/A, 1, 2")).toEqual([]);
  });
});
