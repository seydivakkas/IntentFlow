import { PipelineError } from "../acpqe/contracts.js";
import type { InferenceState, InferenceStatus, TurnResponse } from "../../../shared/types.js";
const terminal = new Set<InferenceState>(["completed","cancelled","timed_out","failed","interrupted"]);
const allowed:Record<InferenceState,InferenceState[]> = {
 queued:["preparing"],preparing:["waiting_model"],waiting_model:["generating_answer","generating_suggestions"],generating_answer:["answer_committed"],answer_committed:["waiting_model"],generating_suggestions:["waiting_model"],completed:[],cancelled:[],timed_out:[],failed:[],interrupted:[]
};
export function abortCode(signal:AbortSignal):string {
 const reason=signal.reason;return reason instanceof Error&&isStopCode(reason.message)?reason.message:"INFERENCE_CANCELLED";
}
export function isStopCode(code:string):boolean{return ["INFERENCE_CANCELLED","INFERENCE_TIMEOUT","SERVER_SHUTTING_DOWN"].includes(code);}
export function checkAbort(signal?:AbortSignal):void{if(signal?.aborted)throw new PipelineError(abortCode(signal));}
export function terminalState(code:string):InferenceState{return code==="INFERENCE_CANCELLED"?"cancelled":code==="INFERENCE_TIMEOUT"?"timed_out":code==="SERVER_SHUTTING_DOWN"||code==="INFERENCE_INTERRUPTED"?"interrupted":"failed";}
export class TurnLifecycle {
 readonly controller=new AbortController();
 private state:InferenceState="queued";
 private turnId:string|null=null;
 private error:string|null=null;
 private timer:ReturnType<typeof setTimeout>;
 private updated=new Date().toISOString();
 promise?:Promise<TurnResponse>;
 constructor(readonly cid:string,readonly key:string,readonly hash:string,timeoutMs=600_000,private readonly onChange?:(status:InferenceStatus)=>void){this.timer=setTimeout(()=>this.cancel("INFERENCE_TIMEOUT"),timeoutMs);this.timer.unref();}
 get signal(){return this.controller.signal;}
 get terminal(){return terminal.has(this.state);}
 get status():InferenceStatus{return {conversation_id:this.cid,request_key:this.key,state:this.state,answer_committed:this.turnId!==null,turn_id:this.turnId,error_code:this.error,cancel_requested:this.signal.aborted,updated_at:this.updated};}
 transition(next:InferenceState):void{if(next===this.state)return;if(this.terminal||(!terminal.has(next)&&!allowed[this.state].includes(next)))throw new PipelineError("INVALID_INFERENCE_TRANSITION");this.state=next;this.updated=new Date().toISOString();this.onChange?.(this.status);}
 commit(id:string):void{this.turnId=id;this.transition("answer_committed");}
 restore(id:string):void{this.turnId=id;}
 cancel(code="INFERENCE_CANCELLED"):boolean{if(this.terminal||this.signal.aborted)return false;this.controller.abort(new PipelineError(code));this.updated=new Date().toISOString();this.onChange?.(this.status);return true;}
 finish(next:InferenceState,code:string|null=null):void{if(this.terminal)return;this.error=code;this.transition(next);clearTimeout(this.timer);}
}
