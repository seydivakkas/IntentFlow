"""Transactional end-to-end ACPQE-2B turn orchestration."""
from dataclasses import asdict
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
from threading import RLock
from acpqe import context_intelligence as context, intent_prediction as intents
from acpqe import next_query_generation as candidates, adaptive_ranking as ranking
from acpqe import dynamic_prompt_expansion as expansion, behavioral_learning as learning
from acpqe.contracts import (PipelineError, ContextSnapshot, CandidateQuery, IntentResult, obj, digest,
                             json_text)
from acpqe.templates import REGISTRY, ANSWER, EXPAND
from memory.database import Database, uid, now
from llm.config import FoundationError, Settings
from llm.offline import blocked_attempts
from llm.ollama import OllamaModel, list_ollama_models


class ActiveSettings:
    """Mutable-backed, Settings-compatible view of the active runtime configuration."""

    def __init__(self, data: dict):
        self._data = dict(data)
        for key, value in self._data.items():
            setattr(self, key, value)

    @property
    def config_hash(self) -> str:
        return hashlib.sha256(
            json.dumps(self._data, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
        ).hexdigest()

    def model_path(self, project_root: Path) -> Path:
        path = Settings._relative(self.MODEL_PATH, "models")
        root = Path(project_root).resolve()
        allowed = root / "models"
        candidate = root / path
        if allowed.exists() and allowed.resolve() != allowed:
            raise FoundationError("MODEL_PATH_ESCAPE")
        if not candidate.resolve().is_relative_to(allowed.resolve() if allowed.exists() else allowed):
            raise FoundationError("MODEL_PATH_ESCAPE")
        if any(p.is_symlink() for p in (candidate, *candidate.parents) if p == allowed or p.is_relative_to(allowed)):
            raise FoundationError("MODEL_SYMLINK_FORBIDDEN")
        if candidate.suffix.lower() != ".gguf":
            raise FoundationError("INVALID_MODEL_EXTENSION")
        return candidate.resolve()


class Service:
    def __init__(self, db: Database, model, settings, root: Path | None = None):
        self.db, self.model, self.settings = db, model, settings
        self._gguf_model = model
        self.root = Path(root).resolve() if root is not None else db.root
        self.lock = RLock()
        self._defaults = {
            **asdict(settings),
            "MODEL_PROVIDER": "gguf",
            "OLLAMA_MODEL": "",
            "suggestion_style": "Dengeli",
            "output_format": "Yapılandırılmış açıklama",
            "intent_threshold": 0.6,
            "min_observations": 3,
            "smoothing": 4,
            "ranking_weights": {
                "relevance": 30,
                "intent_affinity": 25,
                "learned": 35,
                "novelty": 10,
            },
            "context_strategy": "anchor_recent",
            "sliding_window_turns": 4,
            "compression_level": "none",
            "compression_threshold_pct": 75,
            "lock_formulas": True,
            "lock_code": True,
            "lock_pinned": True,
            "budget_mode": "auto_shift",
        }
        self.runtime_cfg = json.loads(json.dumps(self._defaults))
        with self.db.transaction(write=True) as c:
            row = c.execute(
                "SELECT redacted_payload FROM audit_logs WHERE event_type='runtime_config_updated' ORDER BY rowid DESC LIMIT 1"
            ).fetchone()
            if row:
                try:
                    saved = json.loads(row[0])
                    if isinstance(saved, dict):
                        self.runtime_cfg = self._merge_validated(self.runtime_cfg, saved)
                except (ValueError, PipelineError):
                    pass
            active = self._active_settings()
            self.config_id = active.config_hash
            c.execute("INSERT OR IGNORE INTO config_snapshots VALUES(?,?,?)",
                      (self.config_id, self.config_id, json_text(self.runtime_cfg)))
            for version, value in REGISTRY:
                body = value if isinstance(value, str) else json_text(value)
                c.execute("INSERT OR IGNORE INTO prompt_templates VALUES(?,?,?,?)",
                          (digest(version), version, body, digest(body)))
                row = c.execute("SELECT hash FROM prompt_templates WHERE version=?", (version,)).fetchone()
                if row[0] != digest(body):
                    raise PipelineError("TEMPLATE_VERSION_CONFLICT")

    def _active_settings(self) -> ActiveSettings:
        return ActiveSettings(self.runtime_cfg)

    def _merge_validated(self, base: dict, patch: dict) -> dict:
        merged = json.loads(json.dumps(base))
        allowed = {
            "MODEL_PROVIDER", "OLLAMA_MODEL",
            "suggestion_style", "output_format",
            "MODEL_PATH", "TEMPERATURE", "TOP_P", "SEED", "N_CTX", "N_THREADS",
            "N_GPU_LAYERS", "MAX_CONTEXT_TOKENS", "MAX_RESPONSE_TOKENS",
            "MAX_PROMPT_TOKENS", "MAX_SUGGESTION_TOKENS", "MAX_INPUT_CHARS",
            "intent_threshold", "min_observations", "smoothing", "ranking_weights",
            "context_strategy", "sliding_window_turns",
            "compression_level", "compression_threshold_pct",
            "lock_formulas", "lock_code", "lock_pinned", "budget_mode",
        }
        for key, value in patch.items():
            if key not in allowed or value is None:
                continue
            merged[key] = value
        if merged.get("suggestion_style") not in ("Dengeli", "Akademik", "Uygulamalı"):
            raise PipelineError("INVALID_SUGGESTION_STYLE")
        valid_formats = (
            "Yapılandırılmış açıklama",
            "Adım adım çözüm",
            "Karşılaştırmalı tablo",
            "Kısa özet",
            "Ayrıntılı teknik açıklama",
        )
        if merged.get("output_format") not in valid_formats:
            raise PipelineError("INVALID_OUTPUT_FORMAT")
        provider = merged.get("MODEL_PROVIDER", "gguf")
        if provider not in ("gguf", "ollama"):
            raise PipelineError("INVALID_MODEL_PROVIDER")
        ollama_name = str(merged.get("OLLAMA_MODEL") or "").strip()
        if provider == "ollama":
            if not ollama_name or len(ollama_name) > 128 or any(ch in ollama_name for ch in "\r\n\x00"):
                raise PipelineError("INVALID_OLLAMA_MODEL")
        merged["OLLAMA_MODEL"] = ollama_name
        try:
            Settings._relative(merged["MODEL_PATH"], "models")
        except FoundationError:
            raise PipelineError("INVALID_MODEL_PATH") from None
        if not str(merged["MODEL_PATH"]).lower().endswith(".gguf"):
            raise PipelineError("INVALID_MODEL_EXTENSION")
        for key in ("N_CTX", "N_THREADS", "MAX_CONTEXT_TOKENS", "MAX_RESPONSE_TOKENS",
                    "MAX_PROMPT_TOKENS", "MAX_SUGGESTION_TOKENS", "MAX_INPUT_CHARS",
                    "min_observations", "smoothing"):
            v = merged[key]
            if isinstance(v, bool) or not isinstance(v, int) or v <= 0:
                raise PipelineError("INVALID_POSITIVE_INTEGER")
        if not (256 <= merged["N_CTX"] <= 32768 and 1 <= merged["N_THREADS"] <= 64):
            raise PipelineError("INVALID_RUNTIME_LIMIT")
        if (merged["MAX_CONTEXT_TOKENS"] + merged["MAX_RESPONSE_TOKENS"] > merged["N_CTX"] or
                merged["MAX_PROMPT_TOKENS"] > merged["MAX_CONTEXT_TOKENS"] or
                merged["MAX_SUGGESTION_TOKENS"] > merged["MAX_RESPONSE_TOKENS"]):
            raise PipelineError("INVALID_TOKEN_BUDGET")
        ngl = merged["N_GPU_LAYERS"]
        if isinstance(ngl, bool) or not isinstance(ngl, int) or not (-1 <= ngl <= 256):
            raise PipelineError("INVALID_GPU_LAYERS")
        seed = merged["SEED"]
        if isinstance(seed, bool) or not isinstance(seed, int) or not (0 <= seed < 2**31):
            raise PipelineError("INVALID_SEED")
        for key, lo, hi in (("TEMPERATURE", 0.0, 2.0), ("TOP_P", 0.05, 1.0), ("intent_threshold", 0.0, 1.0)):
            val = merged[key]
            if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val) or not (lo <= float(val) <= hi):
                raise PipelineError("INVALID_SAMPLING")
            merged[key] = float(val)
        if not (1 <= merged["min_observations"] <= 20 and 1 <= merged["smoothing"] <= 20):
            raise PipelineError("INVALID_LEARNING_PARAMS")
        rw = merged.get("ranking_weights")
        if not isinstance(rw, dict):
            raise PipelineError("INVALID_RANKING_WEIGHTS")
        clean_rw = {}
        for rk in ("relevance", "intent_affinity", "learned", "novelty"):
            val = rw.get(rk, 0)
            if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val) or val < 0:
                raise PipelineError("INVALID_RANKING_WEIGHTS")
            clean_rw[rk] = float(val)
        if sum(clean_rw.values()) <= 0:
            raise PipelineError("INVALID_RANKING_WEIGHTS")
        merged["ranking_weights"] = clean_rw
        if merged.get("context_strategy") not in context.VALID_STRATEGIES:
            raise PipelineError("INVALID_CONTEXT_STRATEGY")
        swt = merged.get("sliding_window_turns")
        if isinstance(swt, bool) or not isinstance(swt, int) or not (1 <= swt <= 20):
            raise PipelineError("INVALID_SLIDING_WINDOW_TURNS")
        if merged.get("compression_level") not in context.VALID_COMPRESSIONS:
            raise PipelineError("INVALID_COMPRESSION_LEVEL")
        ctp = merged.get("compression_threshold_pct")
        if isinstance(ctp, bool) or not isinstance(ctp, int) or not (30 <= ctp <= 95):
            raise PipelineError("INVALID_COMPRESSION_THRESHOLD")
        for lock_key in ("lock_formulas", "lock_code", "lock_pinned"):
            if not isinstance(merged.get(lock_key), bool):
                raise PipelineError("INVALID_CONTEXT_LOCK")
        if merged.get("budget_mode") not in context.VALID_BUDGET_MODES:
            raise PipelineError("INVALID_BUDGET_MODE")
        return merged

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

    def _pinned_message_ids(self, c, cid: str) -> list[str]:
        row = c.execute(
            "SELECT redacted_payload FROM audit_logs WHERE correlation_id=? AND event_type='context_pins_updated' ORDER BY rowid DESC LIMIT 1",
            (cid,),
        ).fetchone()
        if not row:
            return []
        try:
            payload = json.loads(row[0])
        except ValueError:
            return []
        raw = payload.get("pinned_message_ids") if isinstance(payload, dict) else None
        if not isinstance(raw, list):
            return []
        return list(dict.fromkeys(str(x) for x in raw if isinstance(x, str) and x.strip()))

    def _injected_terms(self, c, cid: str) -> list[str]:
        row = c.execute(
            "SELECT redacted_payload FROM audit_logs WHERE correlation_id=? AND event_type='fidelity_shield_updated' ORDER BY rowid DESC LIMIT 1",
            (cid,),
        ).fetchone()
        if not row:
            return []
        try:
            payload = json.loads(row[0])
        except ValueError:
            return []
        raw = payload.get("injected_terms") if isinstance(payload, dict) else None
        if not isinstance(raw, list):
            return []
        return list(dict.fromkeys(" ".join(str(x).split()).strip() for x in raw if isinstance(x, str) and x.strip()))

    def _latest_intent(self, c, cid: str) -> str | None:
        row = c.execute(
            """SELECT p.payload
               FROM intent_predictions p
               JOIN context_snapshots s ON s.id = p.snapshot_id
               JOIN turns t ON t.id = s.turn_id
               WHERE t.conversation_id = ?
               ORDER BY t.rowid DESC
               LIMIT 1""",
            (cid,),
        ).fetchone()
        if not row:
            return None
        try:
            payload = json.loads(row[0])
        except ValueError:
            return None
        if not isinstance(payload, dict):
            return None
        return payload.get("next_intent") or payload.get("current") or None

    def set_message_pin(self, cid: str, mid: str, pinned: bool) -> dict:
        with self.lock, self.db.transaction(write=True) as c:
            self.db.conversation(c, cid)
            msg = c.execute(
                "SELECT id FROM messages WHERE id=? AND conversation_id=?",
                (mid, cid),
            ).fetchone()
            if msg is None:
                raise PipelineError("MESSAGE_NOT_FOUND")
            current = self._pinned_message_ids(c, cid)
            if pinned:
                if mid not in current:
                    current.append(mid)
            else:
                current = [x for x in current if x != mid]
            self.db.audit(c, cid, "context_pins_updated", {"pinned_message_ids": current})
            return {"conversation_id": cid, "pinned_message_ids": current}

    def update_fidelity_inject(self, cid: str, term: str, action: str) -> dict:
        clean = " ".join(str(term or "").split()).strip()
        if not clean or len(clean) > 200:
            raise PipelineError("INVALID_FIDELITY_TERM")
        if action not in ("add", "remove"):
            raise PipelineError("INVALID_FIDELITY_ACTION")
        with self.lock, self.db.transaction(write=True) as c:
            self.db.conversation(c, cid)
            current = self._injected_terms(c, cid)
            norm = clean.casefold()
            if action == "add":
                if not any(x.casefold() == norm for x in current):
                    if len(current) >= 32:
                        raise PipelineError("FIDELITY_SHIELD_LIMIT")
                    current.append(clean)
            else:
                current = [x for x in current if x.casefold() != norm]
            self.db.audit(c, cid, "fidelity_shield_updated", {"injected_terms": current})
            return {"conversation_id": cid, "injected_terms": current}

    def context_analysis(self, cid: str) -> dict:
        with self.lock, self.db.transaction() as c:
            self.db.conversation(c, cid)
            rows = self.db.history(c, cid, 100)
            pinned_ids = self._pinned_message_ids(c, cid)
            injected = self._injected_terms(c, cid)
            latest_intent = self._latest_intent(c, cid)
            active = self._active_settings()
            cfg_copy = dict(self.runtime_cfg)
        return context.analyze_context(
            rows,
            self.model,
            active,
            conversation_id=cid,
            cfg=cfg_copy,
            intent=latest_intent,
            pinned_message_ids=pinned_ids,
            injected_terms=injected,
        )

    def _answer_messages(self, c, cid, query):
        # Only whole earlier turns; preserve latest user, system instruction, and pinned turns.
        rows = self.db.history(c, cid, 40)
        history = [{"id": r["id"], "role": r["role"], "content": r["content"]} for r in rows]
        if history and history[-1]["role"] == "user":
            raise PipelineError("INCOMPLETE_HISTORY")
        while history and history[0]["role"] != "user":
            history.pop(0)
        active = self._active_settings()
        pinned_set = set(self._pinned_message_ids(c, cid)) if self.runtime_cfg.get("lock_pinned", True) else set()
        while history and sum(len(r["content"]) for r in history) + len(query) + len(ANSWER[1]) > active.MAX_INPUT_CHARS:
            evict_pair = None
            for idx in range(0, len(history) - 1, 2):
                if history[idx]["id"] not in pinned_set and history[idx + 1]["id"] not in pinned_set:
                    evict_pair = idx
                    break
            if evict_pair is not None:
                del history[evict_pair : evict_pair + 2]
            else:
                del history[:2]
        clean_history = [{"role": r["role"], "content": r["content"]} for r in history]
        return [{"role": "system", "content": ANSWER[1]}, *clean_history, {"role": "user", "content": query}]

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
        active = self._active_settings()
        if (query is None) == (suggestion_id is None):
            raise PipelineError("EXACTLY_ONE_TURN_INPUT_REQUIRED")
        if query is not None and (not isinstance(query,str) or not query.strip() or len(query) > active.MAX_INPUT_CHARS):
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
            pinned_ids = self._pinned_message_ids(c, cid)
            injected_terms = self._injected_terms(c, cid)
            prior_intent = self._latest_intent(c, cid)
            if suggestion_id is not None:
                previous, selected = self._candidate(c, cid, suggestion_id)
                if not latest or previous["turn_id"] != latest["id"] or latest["status"] != "complete":
                    raise PipelineError("STALE_SUGGESTION")
                snap = ContextSnapshot(**json.loads(previous["snapshot"]))
                expanded = expansion.expand(
                    selected, snap, self.model, active,
                    output_format=self.runtime_cfg.get("output_format"),
                    injected_terms=injected_terms,
                )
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
                snap = context.build_context(
                    self.db.history(c, cid, 100),
                    self.model,
                    active,
                    self._stats(c, cid, convo),
                    strategy=self.runtime_cfg.get("context_strategy", "anchor_recent"),
                    sliding_window_turns=self.runtime_cfg.get("sliding_window_turns", 4),
                    compression_level=self.runtime_cfg.get("compression_level", "none"),
                    compression_threshold_pct=self.runtime_cfg.get("compression_threshold_pct", 75),
                    lock_formulas=self.runtime_cfg.get("lock_formulas", True),
                    lock_code=self.runtime_cfg.get("lock_code", True),
                    lock_pinned=self.runtime_cfg.get("lock_pinned", True),
                    pinned_message_ids=pinned_ids,
                    budget_mode=self.runtime_cfg.get("budget_mode", "auto_shift"),
                    intent=prior_intent,
                )
                snap_id = uid()
                c.execute("INSERT INTO context_snapshots VALUES(?,?,?,?,?,?,?)",
                          (snap_id,tid,assistant_id,snap.schema_version,json_text(obj(snap)),snap.input_hash,snap.token_count))
                intent = intents.predict(snap,run,threshold=self.runtime_cfg["intent_threshold"])
                pred_id = uid()
                c.execute("INSERT INTO intent_predictions VALUES(?,?,?,?)",
                          (pred_id,snap_id,intent.schema_version,json_text(obj(intent))))
                proposals = candidates.generate(
                    snap, intent, self.model, active, run,
                    style=self.runtime_cfg.get("suggestion_style", "Dengeli"),
                )
                ranked = ranking.rank(
                    proposals, snap, intent, self._stats(c, cid, convo),
                    weights=self.runtime_cfg["ranking_weights"],
                    min_observations=self.runtime_cfg["min_observations"],
                    smoothing=self.runtime_cfg["smoothing"],
                    style=self.runtime_cfg.get("suggestion_style", "Dengeli"),
                )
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

    def preview_suggestion(self, cid: str, sid: str):
        with self.lock, self.db.transaction() as c:
            self.db.conversation(c, cid)
            previous, selected = self._candidate(c, cid, sid)
            snap = ContextSnapshot(**json.loads(previous["snapshot"]))
            active = self._active_settings()
            injected_terms = self._injected_terms(c, cid)
            expanded = expansion.expand(
                selected,
                snap,
                self.model,
                active,
                output_format=self.runtime_cfg.get("output_format"),
                injected_terms=injected_terms,
            )
            return {
                "schema_version": 1,
                "suggestion_id": selected.id,
                "label": selected.label,
                "intent": selected.intent,
                "output_format": self.runtime_cfg.get("output_format"),
                "injected_terms": injected_terms,
                "expanded_prompt": obj(expanded),
            }

    def refresh_suggestions(
        self,
        cid: str,
        tid: str,
        pinned_ids=None,
        exclude_intents=None,
        exclude_labels=None,
        style=None,
    ):
        with self.lock, self.db.transaction(write=True) as c:
            convo = self.db.conversation(c, cid)
            latest = self._latest(c, cid)
            if not latest or latest["id"] != tid or latest["status"] != "complete":
                raise PipelineError("STALE_SUGGESTION")
            if style is not None:
                if style not in ("Dengeli", "Akademik", "Uygulamalı"):
                    raise PipelineError("INVALID_SUGGESTION_STYLE")
                self.runtime_cfg["suggestion_style"] = style
                active_for_save = self._active_settings()
                self.config_id = active_for_save.config_hash
                c.execute("INSERT OR IGNORE INTO config_snapshots VALUES(?,?,?)",
                          (self.config_id, self.config_id, json_text(self.runtime_cfg)))
                self.db.audit(c, uid(), "runtime_config_updated", self.runtime_cfg)

            active = self._active_settings()
            snap_row = c.execute("SELECT id, payload FROM context_snapshots WHERE turn_id=?", (tid,)).fetchone()
            if not snap_row:
                raise PipelineError("SNAPSHOT_NOT_FOUND")
            pred_row = c.execute("SELECT id, payload FROM intent_predictions WHERE snapshot_id=?", (snap_row["id"],)).fetchone()
            if not pred_row:
                raise PipelineError("PREDICTION_NOT_FOUND")
            snap = ContextSnapshot(**json.loads(snap_row["payload"]))
            intent_obj = IntentResult(**json.loads(pred_row["payload"]))

            existing_rows = c.execute(
                """SELECT q.id, q.label, q.intent, q.source, q.schema_version
                   FROM candidate_queries q JOIN ranking_results r ON r.candidate_id=q.id
                   WHERE q.turn_id=? ORDER BY r.rank""",
                (tid,),
            ).fetchall()
            all_turn_labels = [
                r[0] for r in c.execute("SELECT label FROM candidate_queries WHERE turn_id=?", (tid,)).fetchall()
            ]
            pinned_set = set(pinned_ids or ())
            kept = [
                CandidateQuery(r["id"], r["label"], r["intent"], r["source"], r["schema_version"])
                for r in existing_rows
                if r["id"] in pinned_set
            ][:3]
            if len(kept) == 3:
                return self._response(c, tid)

            needed = 3 - len(kept)
            ban_intents = set(exclude_intents or ()) | {k.intent for k in kept}
            ban_labels = list(exclude_labels or ()) + all_turn_labels

            def run(stage, rows, purpose):
                try:
                    result = self.model.generate(rows, purpose=purpose)
                except FoundationError as exc:
                    self.db.audit(c, tid, "refresh_model_error", {"stage": stage, "error_code": str(exc)})
                    raise PipelineError(str(exc)) from None
                self._log_run(c, tid, stage, result)
                return result

            new_proposals = candidates.generate(
                snap,
                intent_obj,
                self.model,
                active,
                run,
                style=self.runtime_cfg.get("suggestion_style", "Dengeli"),
                exclude_intents=ban_intents,
                exclude_labels=ban_labels,
                count=needed,
            )
            combined = [*kept, *new_proposals]
            kept_ids = {k.id for k in kept}
            ranked = ranking.rank(
                combined,
                snap,
                intent_obj,
                self._stats(c, cid, convo),
                weights=self.runtime_cfg["ranking_weights"],
                min_observations=self.runtime_cfg["min_observations"],
                smoothing=self.runtime_cfg["smoothing"],
                style=self.runtime_cfg.get("suggestion_style", "Dengeli"),
                pinned_ids=kept_ids,
            )

            c.execute("SAVEPOINT refresh_candidates")
            try:
                # Preserve historical candidate_queries so behavior_events (like/dislike/impression) stay intact.
                c.execute(
                    "DELETE FROM ranking_results WHERE candidate_id IN (SELECT id FROM candidate_queries WHERE turn_id=?)",
                    (tid,),
                )
                for card in ranked:
                    q = card.candidate
                    if q.id not in kept_ids:
                        c.execute(
                            "INSERT INTO candidate_queries VALUES(?,?,?,?,?,?,?)",
                            (q.id, pred_row["id"], tid, q.label, q.intent, q.source, q.schema_version),
                        )
                    c.execute(
                        "INSERT INTO ranking_results VALUES(?,?,?,?,?,?)",
                        (uid(), q.id, card.score, card.rank, json_text(card.features), card.schema_version),
                    )
                    if q.id not in kept_ids:
                        self._event(c, cid, convo, q, "impression", tid)
                c.execute("RELEASE refresh_candidates")
            except BaseException:
                c.execute("ROLLBACK TO refresh_candidates")
                c.execute("RELEASE refresh_candidates")
                raise
            self.db.audit(c, tid, "suggestions_refreshed", {"kept": len(kept), "generated": len(new_proposals)})
            return self._response(c, tid)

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

    def attach_ollama(self, model_name: str, persist: bool = False):
        with self.lock:
            self.runtime_cfg["MODEL_PROVIDER"] = "ollama"
            self.runtime_cfg["OLLAMA_MODEL"] = model_name
            active = self._active_settings()
            self.config_id = active.config_hash
            with self.db.transaction(write=True) as c:
                c.execute("INSERT OR IGNORE INTO config_snapshots VALUES(?,?,?)",
                          (active.config_hash, active.config_hash, json_text(self.runtime_cfg)))
                if persist:
                    self.db.audit(c, uid(), "runtime_config_updated", self.runtime_cfg)
            self.model = OllamaModel(model_name, active)
            return self.model

    def list_local_models(self):
        provider = self.runtime_cfg.get("MODEL_PROVIDER", "gguf")
        active_ollama = self.runtime_cfg.get("OLLAMA_MODEL", "")
        active_rel = self.runtime_cfg["MODEL_PATH"]
        ollama_ok, ollama_items = list_ollama_models(timeout=2)
        for item in ollama_items:
            item["active"] = (provider == "ollama" and item["name"] == active_ollama)

        gguf_items = []
        models_dir = self.root / "models"
        if models_dir.is_dir() and not models_dir.is_symlink():
            for path in sorted(models_dir.rglob("*.gguf")):
                if not path.is_file() or path.is_symlink():
                    continue
                try:
                    resolved = path.resolve()
                    if not resolved.is_relative_to(models_dir.resolve()):
                        continue
                    rel = "models/" + resolved.relative_to(models_dir.resolve()).as_posix()
                    st_info = resolved.stat()
                except OSError:
                    continue
                gguf_items.append({
                    "provider": "gguf",
                    "name": path.stem,
                    "path": rel,
                    "size_bytes": st_info.st_size,
                    "modified_at": datetime.fromtimestamp(st_info.st_mtime, tz=timezone.utc).isoformat(timespec="seconds"),
                    "active": (provider == "gguf" and rel == active_rel),
                })
        return {"ollama_available": ollama_ok, "ollama": ollama_items, "gguf": gguf_items}

    def get_config(self):
        with self.lock:
            active = self._active_settings()
            is_loaded = bool(getattr(self.model, "is_loaded", True))
            load_error = getattr(self.model, "load_error", None)
            provider = self.runtime_cfg.get("MODEL_PROVIDER", "gguf")
            active_name = (
                self.runtime_cfg.get("OLLAMA_MODEL")
                if provider == "ollama"
                else Path(self.runtime_cfg["MODEL_PATH"]).stem
            )
            return {
                **self.runtime_cfg,
                "active_model_name": active_name or "",
                "backend": "CPU" if self.runtime_cfg["N_GPU_LAYERS"] == 0 else "CUDA",
                "config_hash": active.config_hash,
                "model_loaded": is_loaded,
                "model_error": load_error,
                "defaults": json.loads(json.dumps(self._defaults)),
            }

    def update_config(self, patch: dict):
        with self.lock:
            before = dict(self.runtime_cfg)
            updated = self._merge_validated(self.runtime_cfg, patch)
            active = ActiveSettings(updated)
            with self.db.transaction(write=True) as c:
                c.execute("INSERT OR IGNORE INTO config_snapshots VALUES(?,?,?)",
                          (active.config_hash, active.config_hash, json_text(updated)))
                self.db.audit(c, uid(), "runtime_config_updated", updated)
            self.runtime_cfg = updated
            self.config_id = active.config_hash
            provider = updated.get("MODEL_PROVIDER", "gguf")
            model_reloaded = False
            reload_error = None
            if provider == "ollama":
                if self.model is not self._gguf_model and hasattr(self.model, "close"):
                    self.model.close()
                om = OllamaModel(updated["OLLAMA_MODEL"], active)
                self.model = om
                model_reloaded = om.is_loaded
                reload_error = om.load_error
            else:
                if self.model is not self._gguf_model:
                    if hasattr(self.model, "close"):
                        self.model.close()
                    self.model = self._gguf_model
                reload_keys = ("MODEL_PROVIDER", "MODEL_PATH", "N_CTX", "N_THREADS", "N_GPU_LAYERS", "SEED")
                needs_reload = any(before.get(k) != updated.get(k) for k in reload_keys) or not bool(getattr(self.model, "is_loaded", True))
                if hasattr(self.model, "settings"):
                    self.model.settings = active
                if needs_reload and hasattr(self.model, "reload"):
                    try:
                        self.model.reload(active, strict_manifest=False)
                        model_reloaded = True
                    except FoundationError as exc:
                        reload_error = str(exc)
            return {
                "config": self.get_config(),
                "model_reloaded": model_reloaded,
                "reload_error": reload_error,
            }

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
        provider = self.runtime_cfg.get("MODEL_PROVIDER", "gguf")
        load_metrics = dict(getattr(self.model, "load_metrics", None) or {})
        if provider == "ollama":
            model_exists = bool(getattr(self.model, "is_loaded", False))
            model_bytes = load_metrics.get("size_bytes")
            active_name = self.runtime_cfg.get("OLLAMA_MODEL", "")
        else:
            model_file = self.root / self.runtime_cfg["MODEL_PATH"]
            model_exists = model_file.is_file()
            model_bytes = model_file.stat().st_size if model_exists else None
            active_name = Path(self.runtime_cfg["MODEL_PATH"]).stem
        norm_weights = ranking.normalize_weights(self.runtime_cfg["ranking_weights"])
        return {
            "conversation_count": conversation_count,
            "turn_count": turn_count,
            "run_count": len(rows),
            "p95_latency_ms": p95_latency,
            "avg_tokens_per_second": avg_tps,
            "peak_rss_bytes": peak_rss,
            "peak_vram_bytes": peak_vram,
            "load_metrics": load_metrics,
            "provider": provider,
            "active_model_name": active_name,
            "model_loaded": bool(getattr(self.model, "is_loaded", True)),
            "model_error": getattr(self.model, "load_error", None),
            "active_model_path": f"ollama://{active_name}" if provider == "ollama" else self.runtime_cfg["MODEL_PATH"],
            "model_file_exists": model_exists,
            "model_file_bytes": model_bytes,
            "blocked_network_attempts": blocked_attempts(),
            "ranking_version": "rank.v1",
            "ranking_weights": norm_weights,
            "raw_ranking_weights": dict(self.runtime_cfg["ranking_weights"]),
            "minimum_observations": self.runtime_cfg["min_observations"],
            "smoothing": self.runtime_cfg["smoothing"],
            "intent_threshold": self.runtime_cfg["intent_threshold"],
        }
