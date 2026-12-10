import type { DatabaseSync } from "node:sqlite";
import type { InferenceStatus, RuntimeJob, RuntimeJobEvent, RuntimeJobKind } from "../../../shared/types.js";
import { Database, nowIso, uid } from "../db.js";
const TERMINAL_SQL="'completed','cancelled','timed_out','failed','interrupted'";
export const RETENTION=1000;
export function safeError(code:unknown):string|null{return code===null||code===undefined?null:typeof code==="string"&&/^[A-Z][A-Z0-9_]{0,79}$/.test(code)?code:"LOCAL_PIPELINE_ERROR";}
type Row=Omit<RuntimeJob,"cancel_requested">&{cancel_requested:number;input_hash:string|null};
const fields="id,kind,conversation_id,request_key,turn_id,state,cancel_requested,error_code,created_at,updated_at";
function publicRow(row:Row):RuntimeJob{const {input_hash,...rest}=row;return {...rest,cancel_requested:Boolean(row.cancel_requested)};}
export function diagnosticCsv(events:RuntimeJobEvent[]):string {
 const escape=(v:unknown)=>{const raw=String(v??"");const safe=/^[=+\-@\t\r]/.test(raw)?"\u0027"+raw:raw;return '"'+safe.replace(/"/g,'""')+'"';};
 return ["id,job_id,state,cancel_requested,error_code,at",...events.map(e=>[e.id,e.job_id,e.state,e.cancel_requested,e.error_code,e.at].map(escape).join(","))].join("\r\n")+"\r\n";
}
/** Additive Studio tables; do not alter the shared migration checksum or user_version. */
export class JobRegistry{
 degraded=false;
 constructor(private readonly db:Database){
  db.transaction(c=>{
   c.exec(`CREATE TABLE IF NOT EXISTS studio_runtime_jobs (
    id TEXT PRIMARY KEY,kind TEXT NOT NULL,conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
    request_key TEXT, input_hash TEXT,turn_id TEXT,state TEXT NOT NULL,cancel_requested INTEGER NOT NULL,
    error_code TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS studio_turn_job_key ON studio_runtime_jobs(conversation_id,request_key) WHERE request_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS studio_runtime_events (id INTEGER PRIMARY KEY AUTOINCREMENT,job_id TEXT NOT NULL REFERENCES studio_runtime_jobs(id) ON DELETE CASCADE,
    state TEXT NOT NULL,cancel_requested INTEGER NOT NULL,error_code TEXT,at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS studio_runtime_events_job ON studio_runtime_events(job_id,id);
   `);
   const active=c.prepare(`SELECT * FROM studio_runtime_jobs WHERE state NOT IN (${TERMINAL_SQL})`).all() as unknown as Row[];
   for(const row of active){
    // Reconcile a completed answer transaction if the last lifecycle write was interrupted.
    const turn=row.request_key&&row.conversation_id?c.prepare("SELECT id,status,error_code FROM turns WHERE conversation_id=? AND request_key=?").get(row.conversation_id,row.request_key) as {id:string;status:string;error_code:string|null}|undefined:undefined;
    const state=turn?.status==="complete"?"completed":"interrupted";
    const code=state==="completed"?null:"INFERENCE_INTERRUPTED";
    const at=nowIso();
    c.prepare("UPDATE studio_runtime_jobs SET state=?,error_code=?,turn_id=?,updated_at=? WHERE id=?").run(state,code,turn?.id??row.turn_id,at,row.id);
    this.event(c,row.id,state,Boolean(row.cancel_requested),code,at);
   }
   this.prune(c);
  },{write:true});
 }
 private event(c:DatabaseSync,id:string,state:string,cancel:boolean,code:string|null,at:string){
  c.prepare("INSERT INTO studio_runtime_events(job_id,state,cancel_requested,error_code,at) VALUES(?,?,?,?,?)").run(id,state,Number(cancel),code,at);
  c.prepare("DELETE FROM studio_runtime_events WHERE job_id=? AND id NOT IN (SELECT id FROM studio_runtime_events WHERE job_id=? ORDER BY id DESC LIMIT 64)").run(id,id);
 }
 private prune(c:DatabaseSync){c.exec(`DELETE FROM studio_runtime_jobs WHERE state IN (${TERMINAL_SQL}) AND id NOT IN (SELECT id FROM studio_runtime_jobs WHERE state IN (${TERMINAL_SQL}) ORDER BY updated_at DESC,id DESC LIMIT ${RETENTION})`);}
 create(kind:RuntimeJobKind,cid:string|null,requestKey:string|null,hash:string|null,tid:string|null=null):string{
  const id=uid(),at=nowIso();
  this.db.transaction(c=>{
   if(cid)this.db.conversation(c,cid);
   c.prepare("INSERT INTO studio_runtime_jobs VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,kind,cid,requestKey,hash,tid,"queued",0,null,at,at);
   this.event(c,id,"queued",false,null,at);
  },{write:true});return id;
 }
 update(id:string,status:InferenceStatus):void{
  try{this.db.transaction(c=>{
   const code=safeError(status.error_code),at=nowIso();
   const changed=c.prepare("UPDATE studio_runtime_jobs SET state=?,cancel_requested=?,error_code=?,turn_id=COALESCE(?,turn_id),updated_at=? WHERE id=?").run(status.state,Number(status.cancel_requested),code,status.turn_id,at,id);
   if(changed.changes){this.event(c,id,status.state,status.cancel_requested,code,at);this.prune(c);}
  },{write:true});}catch{this.degraded=true;}
 }
 find(cid:string,key:string):{job:RuntimeJob;hash:string|null}|null{
  return this.db.transaction(c=>{const row=c.prepare("SELECT * FROM studio_runtime_jobs WHERE conversation_id=? AND request_key=?").get(cid,key) as unknown as Row|undefined;return row?{job:publicRow(row),hash:row.input_hash}:null;});
 }
 get(id:string):RuntimeJob|null{return this.db.transaction(c=>{const row=c.prepare("SELECT * FROM studio_runtime_jobs WHERE id=?").get(id) as unknown as Row|undefined;return row?publicRow(row):null;});}
 snapshot():{jobs:RuntimeJob[];events:RuntimeJobEvent[]}{
  return this.db.transaction(c=>{
   const rows=c.prepare(`SELECT ${fields} FROM studio_runtime_jobs ORDER BY CASE WHEN state IN (${TERMINAL_SQL}) THEN 1 ELSE 0 END,updated_at DESC,id DESC LIMIT 1100`).all() as unknown as Row[];
   const events=(c.prepare("SELECT id,job_id,state,cancel_requested,error_code,at FROM studio_runtime_events ORDER BY id DESC LIMIT 5000").all() as unknown as (Omit<RuntimeJobEvent,"cancel_requested">&{cancel_requested:number})[]).map(e=>({...e,cancel_requested:Boolean(e.cancel_requested)}));
   return {jobs:rows.map(publicRow),events};
  });
 }
}
