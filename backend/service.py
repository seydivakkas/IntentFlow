"""Transactional end-to-end ACPQE-2B turn orchestration."""
from dataclasses import asdict
import json
import math
from pathlib import Path
from threading import RLock
from acpqe import context_intelligence as context, intent_prediction as intents
from acpqe import next_query_generation as candidates, adaptive_ranking as ranking
from acpqe import dynamic_prompt_expansion as expansion, behavioral_learning as learning
from acpqe.contracts import (PipelineError, ContextSnapshot, CandidateQuery, obj, digest,
                             json_text)
from acpqe.templates import REGISTRY, ANSWER, EXPAND
from memory.database import Database, uid, now
from llm.config import FoundationError
from llm.offline import blocked_attempts


class Service:
    def __init__(self, db: Database, model, settings, root: Path | None = None):
        self.db, self.model, self.settings = db, model, settings
        self.root = Path(root) if root is not None else None
        self.lock = RLock()
        self.config_id = settings.config_hash
        with self.db.transaction(write=True) as c:
            config = asdict(settings)
            c.execute("INSERT OR IGNORE INTO config_snapshots VALUES(?,?,?)",
                      (self.config_id, self.config_id, json_text(config)))
            for version, value in REGISTRY:
                body = value if isinstance(value, str) else json_text(value)
                c.execute("INSERT OR IGNORE INTO prompt_templates VALUES(?,?,?,?)",
                          (digest(version), version, body, digest(body)))
                row = c.execute("SELECT hash FROM prompt_templates WHERE version=?", (version,)).fetchone()
                if row[0] != digest(body):
                    raise PipelineError("TEMPLATE_VERSION_CONFLICT")

    def create(self, consent):
        with self.lock, self.db.transaction(write=True) as c:
            cid = uid()
            c.execute("INSERT INTO conversations VALUES(?,?,?,0)", (cid, now(), int(consent)))
            self.db.audit(c, uid(), "conversation_created", {"learning_enabled": bool(consent)})
            return {"id": cid, "consent": bool(consent), "schema_version": 1}

    def list_conversations(self):
        with self.db.transaction() as c:
            return [dict(row) for row in c.execute(
                "SELECT id,created_at,consent,learning_epoch FROM conversations ORDER BY rowid DESC LIMIT 100")]

    def _latest(self, c, cid):
        return c.execute("SELECT * FROM turns WHERE conversation_id=? ORDER BY rowid DESC LIMIT 1", (cid,)).fetchone()

    def _response(self, c, tid):
        turn = c.execute("SELECT * FROM turns WHERE id=?", (tid,)).fetchone()
        messages = [dict(r) for r in c.execute(
            "SELECT id,role,content,created_at FROM messages WHERE turn_id=? ORDER BY rowid", (tid,))]
        cards = [dict(r) for r in c.execute(
            """SELECT q.id,q.label,q.intent,q.source,r.score,r.rank,r.features
               FROM candidate_queries q JOIN ranking_results r ON r.candidate_id=q.id
               WHERE q.turn_id=? ORDER BY r.rank""", (tid,))]
        for card in cards:
            card["features"] = json.loads(card["features"])
        prompt = c.execute("SELECT payload FROM expanded_prompts WHERE turn_id=?", (tid,)).fetchone()
        runs = [dict(r) for r in c.execute(
            "SELECT stage,metadata FROM model_runs WHERE turn_id=? ORDER BY rowid", (tid,))]
        for run in runs:
            run["metadata"] = json.loads(run["metadata"])
        return {"schema_version": 1, "conversation_id": turn["conversation_id"], "turn_id": tid,
                "status": turn["status"], "error_code": turn["error_code"], "messages": messages,
                "suggestions": cards, "expanded_prompt": json.loads(prompt[0]) if prompt else None,
                "model_runs": runs}

    def get(self, cid):
        with self.db.transaction() as c:
            convo = dict(self.db.conversation(c, cid))
            latest = self._latest(c, cid)
            messages = self.db.history(c, cid, 40)
            return {"schema_version": 1, "conversation": convo, "messages": messages,
                    "latest": self._response(c, latest["id"]) if latest else None}

    def _log_run(self, c, tid, stage, result, message_id=None, expanded_id=None):
        c.execute("INSERT INTO model_runs VALUES(?,?,?,?,?,?,?,?,?)",
                  (uid(), tid, self.config_id, stage, message_id, expanded_id,
                   json_text(result.metrics), digest(result.text), now()))

    def _answer_messages(self, c, cid, query):
        # Only whole earlier turns; preserve latest user and system instruction.
        rows = self.db.history(c, cid, 20)
        history = [{"role": r["role"], "content": r["content"]} for r in rows]
        if history and history[-1]["role"] == "user":
            raise PipelineError("INCOMPLETE_HISTORY")
        while history and history[0]["role"] != "user":
            history.pop(0)
        while history and sum(len(r["content"]) for r in history) + len(query) + len(ANSWER[1]) > self.settings.MAX_INPUT_CHARS:
            del history[:2]
        return [{"role": "system", "content": ANSWER[1]}, *history, {"role": "user", "content": query}]

    def _candidate(self, c, cid, sid):
        row = c.execute("""SELECT q.*,s.id AS snapshot_id,s.payload AS snapshot
                           FROM candidate_queries q JOIN turns t ON t.id=q.turn_id
                           JOIN context_snapshots s ON s.turn_id=t.id
                           WHERE q.id=? AND t.conversation_id=?""", (sid, cid)).fetchone()
        if row is None:
            raise PipelineError("SUGGESTION_NOT_FOUND")
        candidate = CandidateQuery(row["id"], row["label"], row["intent"], row["source"])
        return row, candidate

    def _event(self, c, cid, convo, candidate, kind, correlation=None):
        if not convo["consent"]:
            return None
        ev = learning.event(candidate, kind, convo["learning_epoch"])
        before = self._stats(c,cid,convo).get(ev.intent,{})
        eid = uid()
        cursor = c.execute("INSERT OR IGNORE INTO behavior_events VALUES(?,?,?,?,?,?,?,?)",
                           (eid, cid, ev.candidate_id, ev.intent, ev.event_type, ev.epoch, ev.schema_version, now()))
        if cursor.rowcount:
            after = self._stats(c,cid,convo).get(ev.intent,{})
            self.db.audit(c, correlation or uid(), "learning_event", {"kind": kind, "intent": ev.intent, "epoch": ev.epoch, "counts_before":before,"counts_after":after})
            return eid
        return None

    def _stats(self, c, cid, convo):
        if not convo["consent"]:
            return {}
        rows = c.execute("SELECT intent,event_type FROM behavior_events WHERE conversation_id=? AND epoch=?",
                         (cid, convo["learning_epoch"]))
        return learning.summarize(rows)

    def turn(self, cid, key, query=None, suggestion_id=None):
        if (query is None) == (suggestion_id is None):
            raise PipelineError("EXACTLY_ONE_TURN_INPUT_REQUIRED")
        if query is not None and (not isinstance(query,str) or not query.strip() or len(query) > self.settings.MAX_INPUT_CHARS):
            raise PipelineError("INVALID_USER_MESSAGE")
        request_hash = digest(json_text({"query":query,"suggestion_id":suggestion_id}))
        with self.lock, self.db.transaction(write=True) as c:
            convo = self.db.conversation(c, cid)
            prior = c.execute("SELECT id,request_hash FROM turns WHERE conversation_id=? AND request_key=?", (cid,key)).fetchone()
            if prior:
                if prior["request_hash"] != request_hash:
                    raise PipelineError("IDEMPOTENCY_KEY_CONFLICT")
                return self._response(c, prior["id"])
            if c.execute("SELECT COUNT(*) FROM turns WHERE conversation_id=?",(cid,)).fetchone()[0] >= 100:
                raise PipelineError("CONVERSATION_TURN_LIMIT_EXPORT_OR_NEW")
            tid, expanded_id, expanded, selected, previous = uid(), None, None, None, None
            latest = self._latest(c, cid)
            if suggestion_id is not None:
                previous, selected = self._candidate(c, cid, suggestion_id)
                if not latest or previous["turn_id"] != latest["id"] or latest["status"] != "complete":
                    raise PipelineError("STALE_SUGGESTION")
                snap = ContextSnapshot(**json.loads(previous["snapshot"]))
                expanded = expansion.expand(selected, snap, self.model, self.settings)
                query = selected.label
                prompt = [{"role":"system","content":ANSWER[1]},{"role":"user","content":expanded.text}]
            else:
                query = query.strip()
                prompt = self._answer_messages(c, cid, query)
            c.execute("INSERT INTO turns VALUES(?,?,?,?,?,?,?)",
                      (tid,cid,key,request_hash,now(),None,"processing"))
            user_id, assistant_id = uid(), uid()
            c.execute("INSERT INTO messages VALUES(?,?,?,?,?,?)", (user_id,cid,tid,"user",query,now()))
            if expanded is not None:
                expanded_id = uid()
                c.execute("INSERT INTO expanded_prompts VALUES(?,?,?,?,?,?,?,?)",
                    (expanded_id,tid,selected.id,previous["snapshot_id"],digest(EXPAND[0]),
                     json_text(obj(expanded)),expanded.prompt_hash,expanded.token_count))
                self._event(c,cid,convo,selected,"click",tid)
            try:
                answer = self.model.generate(prompt, purpose="expanded_prompt" if expanded else "answer")
            except FoundationError as exc:
                # Rollback the incomplete answer turn. Never return fake content.
                raise PipelineError(str(exc)) from None
            c.execute("INSERT INTO messages VALUES(?,?,?,?,?,?)",
                      (assistant_id,cid,tid,"assistant",answer.text,now()))
            self._log_run(c,tid,"answer",answer,assistant_id,expanded_id)

            def run(stage, rows, purpose):
                try:
                    result = self.model.generate(rows, purpose=purpose)
                except FoundationError as exc:
                    self.db.audit(c,tid,"analysis_model_error",{"stage":stage,"error_code":str(exc)})
                    if str(exc) in ("INVALID_MODEL_OUTPUT","PROMPT_TOKEN_LIMIT","INPUT_CHARACTER_LIMIT"):
                        raise PipelineError(str(exc)) from None
                    raise
                self._log_run(c,tid,stage,result)
                return result

            # Save answer and successful analysis traces even when no valid triple is produced.
            # Candidate rows/ranks/impressions commit together or not at all.
            try:
                snap = context.build_context(self.db.history(c,cid,20), self.model,self.settings,self._stats(c,cid,convo))
                snap_id = uid()
                c.execute("INSERT INTO context_snapshots VALUES(?,?,?,?,?,?,?)",
                          (snap_id,tid,assistant_id,snap.schema_version,json_text(obj(snap)),snap.input_hash,snap.token_count))
                intent = intents.predict(snap,run)
                pred_id = uid()
                c.execute("INSERT INTO intent_predictions VALUES(?,?,?,?)",
                          (pred_id,snap_id,intent.schema_version,json_text(obj(intent))))
                proposals = candidates.generate(snap,intent,self.model,self.settings,run)
                ranked = ranking.rank(proposals,snap,intent,self._stats(c,cid,convo))
                c.execute("SAVEPOINT save_candidates")
                try:
                    for card in ranked:
                        q = card.candidate
                        c.execute("INSERT INTO candidate_queries VALUES(?,?,?,?,?,?,?)",
                                  (q.id,pred_id,tid,q.label,q.intent,q.source,q.schema_version))
                        c.execute("INSERT INTO ranking_results VALUES(?,?,?,?,?,?)",
                                  (uid(),q.id,card.score,card.rank,json_text(card.features),card.schema_version))
                        # Operationally an offered impression, not proof browser rendered it.
                        self._event(c,cid,convo,q,"impression",tid)
                    c.execute("RELEASE save_candidates")
                except BaseException:
                    c.execute("ROLLBACK TO save_candidates")
                    c.execute("RELEASE save_candidates")
                    raise
                c.execute("UPDATE turns SET status='complete' WHERE id=?", (tid,))
                self.db.audit(c,tid,"turn_completed",{"candidate_count":3,"expanded":expanded is not None})
            except (PipelineError, FoundationError) as exc:
                c.execute("UPDATE turns SET status='suggestions_failed',error_code=? WHERE id=?", (str(exc),tid))
                self.db.audit(c,tid,"suggestions_failed",{"error_code":str(exc)})
            return self._response(c,tid)

    def feedback(self, cid, sid, rating):
        with self.lock,self.db.transaction(write=True) as c:
            convo = self.db.conversation(c,cid)
            if not convo["consent"]:
                raise PipelineError("LEARNING_CONSENT_REQUIRED")
            _,candidate = self._candidate(c,cid,sid)
            old = c.execute("SELECT event_type FROM behavior_events WHERE candidate_id=? AND epoch=? AND event_type IN('like','dislike')",
                            (sid,convo["learning_epoch"])).fetchone()
            kind = "like" if rating == 1 else "dislike"
            if old:
                if old[0] != kind:
                    raise PipelineError("FEEDBACK_ALREADY_RECORDED")
                return {"recorded":False,"already_recorded":True}
            eid = self._event(c,cid,convo,candidate,kind)
            c.execute("INSERT INTO feedback_events VALUES(?,?,?,?)", (uid(),eid,rating,now()))
            return {"recorded":True,"already_recorded":False}

    def reset(self,cid,consent=None):
        with self.lock,self.db.transaction(write=True) as c:
            convo = self.db.conversation(c,cid)
            enabled = convo["consent"] if consent is None else int(consent)
            epoch = convo["learning_epoch"]+1
            c.execute("UPDATE conversations SET learning_epoch=?,consent=? WHERE id=?", (epoch,enabled,cid))
            self.db.audit(c,uid(),"learning_reset",{"new_epoch":epoch,"enabled":bool(enabled)})
            return {"learning_epoch":epoch,"consent":bool(enabled),"prior_events_archived":True}

    def export(self,cid):
        with self.db.transaction() as c:
            convo = dict(self.db.conversation(c,cid))
            tids = [r[0] for r in c.execute("SELECT id FROM turns WHERE conversation_id=? ORDER BY rowid",(cid,))]
            return {"schema_version":1,"conversation":convo,"turns":[self._response(c,t) for t in tids],
                    "context_snapshots":[dict(r) for r in c.execute("SELECT s.* FROM context_snapshots s JOIN turns t ON t.id=s.turn_id WHERE t.conversation_id=?",(cid,))],
                    "intent_predictions":[dict(r) for r in c.execute("SELECT p.* FROM intent_predictions p JOIN context_snapshots s ON s.id=p.snapshot_id JOIN turns t ON t.id=s.turn_id WHERE t.conversation_id=?",(cid,))],
                    "behavior_events":[dict(r) for r in c.execute("SELECT * FROM behavior_events WHERE conversation_id=?",(cid,))],
                    "feedback_events":[dict(r) for r in c.execute("SELECT f.* FROM feedback_events f JOIN behavior_events b ON b.id=f.behavior_event_id WHERE b.conversation_id=?",(cid,))]}

    def delete(self,cid):
        with self.lock,self.db.transaction(write=True,enforce_budget=False) as c:
            self.db.conversation(c,cid)
            c.execute("DELETE FROM conversations WHERE id=?", (cid,))
            self.db.audit(c,uid(),"conversation_deleted",{"tombstone":True})
        c = self.db.connect()
        try:
            c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        finally:
            c.close()
        return {"deleted":True}

    def runtime_stats(self):
        with self.db.transaction() as c:
            conversation_count = c.execute("SELECT COUNT(*) FROM conversations").fetchone()[0]
            turn_count = c.execute("SELECT COUNT(*) FROM turns").fetchone()[0]
            rows = c.execute("SELECT metadata FROM model_runs").fetchall()
        latencies = []
        tps_values = []
        peak_rss = None
        peak_vram = None
        for (raw,) in rows:
            try:
                meta = json.loads(raw) if raw else {}
            except ValueError:
                continue
            if not isinstance(meta, dict):
                continue
            lat = meta.get("latency_ms")
            if isinstance(lat, (int, float)):
                latencies.append(float(lat))
            tps = meta.get("tokens_per_second_end_to_end")
            if isinstance(tps, (int, float)):
                tps_values.append(float(tps))
            rss = meta.get("peak_rss_bytes_sampled")
            if isinstance(rss, (int, float)):
                peak_rss = max(peak_rss or 0, int(rss))
            vram = meta.get("peak_vram_bytes_sampled")
            if isinstance(vram, (int, float)):
                peak_vram = max(peak_vram or 0, int(vram))
        latencies.sort()
        p95_latency = None
        if latencies:
            idx = max(0, min(len(latencies) - 1, math.ceil(0.95 * len(latencies)) - 1))
            p95_latency = round(latencies[idx], 3)
        avg_tps = round(sum(tps_values) / len(tps_values), 3) if tps_values else None
        model_file = (self.root / self.settings.MODEL_PATH) if self.root else Path(self.settings.MODEL_PATH)
        model_exists = model_file.is_file()
        model_bytes = model_file.stat().st_size if model_exists else None
        load_metrics = dict(getattr(self.model, "load_metrics", None) or {})
        return {
            "conversation_count": conversation_count,
            "turn_count": turn_count,
            "run_count": len(rows),
            "p95_latency_ms": p95_latency,
            "avg_tokens_per_second": avg_tps,
            "peak_rss_bytes": peak_rss,
            "peak_vram_bytes": peak_vram,
            "load_metrics": load_metrics,
            "model_file_exists": model_exists,
            "model_file_bytes": model_bytes,
            "blocked_network_attempts": blocked_attempts(),
            "ranking_version": "rank.v1",
            "ranking_weights": dict(ranking.WEIGHTS),
            "minimum_observations": 3,
        }
