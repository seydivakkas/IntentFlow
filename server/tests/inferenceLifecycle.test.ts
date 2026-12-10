import {describe,it,expect} from "vitest";
import {TurnLifecycle} from "../src/llm/inferenceLifecycle.js";
import {SessionScheduler,InferenceQueue} from "../src/llm/inferenceQueue.js";
const tick=()=>new Promise<void>(r=>setImmediate(r));
describe("inference lifecycle",()=>{
 it("enforces state order and distinguishes cancellation request from completion",()=>{
  const j=new TurnLifecycle("a","b","h");
  expect(()=>j.transition("generating_answer")).toThrow("INVALID_INFERENCE_TRANSITION");
  j.transition("preparing");j.transition("waiting_model");j.transition("generating_answer");j.commit("t");j.transition("waiting_model");j.transition("generating_suggestions");
  expect(j.cancel()).toBe(true);expect(j.status.state).toBe("generating_suggestions");expect(j.status.answer_committed).toBe(true);
  j.finish("cancelled","INFERENCE_CANCELLED");expect(j.cancel()).toBe(false);
 });
 it("removes cancelled session task before admission",async()=>{
  const s=new SessionScheduler(1,3),controller=new AbortController();
  let release!:()=>void;const a=s.runSession("a",()=>new Promise<void>(r=>{release=r;}));await tick();
  let ran=false;const b=s.runSession("a",()=>{ran=true;},controller.signal);const failed=expect(b).rejects.toThrow("INFERENCE_CANCELLED");
  controller.abort();await failed;expect(s.stats.waiting_sessions).toBe(0);release();await a;await s.idle();expect(ran).toBe(false);
 });
 it("removes cancelled GPU task and drains active job",async()=>{
  const q=new InferenceQueue(2),c=new AbortController();let release!:()=>void;
  const a=q.run(()=>new Promise<void>(r=>{release=r;}));await tick();
  const b=q.run(()=>1,c.signal);const failed=expect(b).rejects.toThrow("INFERENCE_CANCELLED");c.abort();await failed;
  expect(q.stats.waiting).toBe(0);q.stop();await expect(q.run(()=>2)).rejects.toThrow("SERVER_SHUTTING_DOWN");release();await a;
 });
 it("sets hard turn deadline without pretending an adapter has stopped",async()=>{
  const j=new TurnLifecycle("a","b","h",5);await new Promise(r=>setTimeout(r,20));
  expect(j.signal.aborted).toBe(true);expect(j.status.state).toBe("queued");j.finish("timed_out","INFERENCE_TIMEOUT");expect(j.status.state).toBe("timed_out");
 });
});
