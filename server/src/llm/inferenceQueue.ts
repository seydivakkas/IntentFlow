import { PipelineError } from "../acpqe/contracts.js";
import { checkAbort, abortCode } from "./inferenceLifecycle.js";
type Task={key:string|null;start:()=>void;reject:()=>void};
export class SessionScheduler {
 private readonly pending:Task[]=[];
 private readonly active=new Set<string>();
 private exclusive=false;
 private stopped=false;
 private idleWaiters:(()=>void)[]=[];
 constructor(private readonly maxActive=8,private readonly maxPending=32){if(!Number.isInteger(maxActive)||maxActive<1||!Number.isInteger(maxPending)||maxPending<1)throw new Error("INVALID_QUEUE_LIMIT");}
 get stats(){return {active_sessions:this.active.size,waiting_sessions:this.pending.filter(t=>t.key!==null).length,exclusive_active:this.exclusive,exclusive_waiting:this.pending.filter(t=>t.key===null).length,max_active_sessions:this.maxActive,max_pending:this.maxPending};}
 stop():void{this.stopped=true;for(const task of this.pending.splice(0))task.reject();this.notifyIdle();}
 idle():Promise<void>{if(!this.exclusive&&!this.active.size&&!this.pending.length)return Promise.resolve();return new Promise(r=>this.idleWaiters.push(r));}
 private notifyIdle():void{if(!this.exclusive&&!this.active.size&&!this.pending.length)for(const done of this.idleWaiters.splice(0))done();}
 runSession<T>(key:string,fn:()=>T|Promise<T>,signal?:AbortSignal):Promise<T>{return this.enqueue(key,fn,signal);}
 runExclusive<T>(fn:()=>T|Promise<T>):Promise<T>{return this.enqueue(null,fn);}
 private enqueue<T>(key:string|null,fn:()=>T|Promise<T>,signal?:AbortSignal):Promise<T>{
  if(this.stopped)return Promise.reject(new PipelineError("SERVER_SHUTTING_DOWN"));
  if(signal?.aborted)return Promise.reject(new PipelineError(abortCode(signal)));
  if(this.pending.length>=this.maxPending)return Promise.reject(new PipelineError("SESSION_QUEUE_FULL"));
  return new Promise<T>((resolve,reject)=>{
   const onAbort=()=>{const i=this.pending.indexOf(task);if(i>=0){this.pending.splice(i,1);task.reject();this.pump();this.notifyIdle();}};
   const cleanup=()=>signal?.removeEventListener("abort",onAbort);
   const task:Task={key,reject:()=>{cleanup();reject(new PipelineError(signal?.aborted?abortCode(signal):"SERVER_SHUTTING_DOWN"));},start:()=>{
    cleanup();if(key===null)this.exclusive=true;else this.active.add(key);
    void Promise.resolve().then(()=>{checkAbort(signal);return fn();}).then(resolve,reject).finally(()=>{if(key===null)this.exclusive=false;else this.active.delete(key);this.pump();this.notifyIdle();});
   }};
   this.pending.push(task);signal?.addEventListener("abort",onAbort,{once:true});this.pump();
  });
 }
 private pump():void{
  if(this.exclusive||this.stopped)return;
  for(let i=0;i<this.pending.length;){const task=this.pending[i];if(task.key===null){if(i===0&&this.active.size===0){this.pending.splice(0,1);task.start();}return;}if(this.active.size>=this.maxActive)return;if(this.active.has(task.key)){i++;continue;}this.pending.splice(i,1);task.start();}
 }
}
export class InferenceQueue {
 private active=false;
 private readonly pending:{start:()=>void;reject:()=>void}[]=[];
 private completed=0;private failed=0;private rejected=0;private stopped=false;
 constructor(private readonly maxPending=8){if(!Number.isInteger(maxPending)||maxPending<1)throw new Error("INVALID_QUEUE_LIMIT");}
 get stats(){return {active:Number(this.active),waiting:this.pending.length,concurrency:1,max_pending:this.maxPending,completed:this.completed,failed:this.failed,rejected:this.rejected};}
 stop():void{this.stopped=true;for(const task of this.pending.splice(0))task.reject();}
 run<T>(fn:(waitMs:number)=>T|Promise<T>,signal?:AbortSignal):Promise<T>{
  if(this.stopped)return Promise.reject(new PipelineError("SERVER_SHUTTING_DOWN"));
  if(signal?.aborted)return Promise.reject(new PipelineError(abortCode(signal)));
  if(this.pending.length>=this.maxPending){this.rejected++;return Promise.reject(new PipelineError("INFERENCE_QUEUE_FULL"));}
  const queued=performance.now();
  return new Promise<T>((resolve,reject)=>{
   const onAbort=()=>{const i=this.pending.indexOf(task);if(i>=0){this.pending.splice(i,1);task.reject();}};
   const cleanup=()=>signal?.removeEventListener("abort",onAbort);
   const task={reject:()=>{cleanup();this.rejected++;reject(new PipelineError(signal?.aborted?abortCode(signal):"SERVER_SHUTTING_DOWN"));},start:()=>{
    cleanup();this.active=true;const wait=Math.max(0,performance.now()-queued);
    void Promise.resolve().then(()=>{checkAbort(signal);return fn(wait);}).then(v=>{this.completed++;resolve(v);},e=>{this.failed++;reject(e);}).finally(()=>{this.active=false;this.pump();});
   }};
   this.pending.push(task);signal?.addEventListener("abort",onAbort,{once:true});this.pump();
  });
 }
 private pump():void{if(!this.active&&!this.stopped)this.pending.shift()?.start();}
}
