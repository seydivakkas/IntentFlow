"""F02-F08 isolated unit/integration tests. Fake runtime is test-only, NOT real acceptance."""
from dataclasses import replace
from pathlib import Path
import json
import tempfile
import unittest
from uuid import uuid4

from acpqe.contracts import CandidateQuery, PipelineError, IntentResult
from acpqe.context_intelligence import build_context
from acpqe.adaptive_ranking import rank
from acpqe.behavioral_learning import summarize
from acpqe.next_query_generation import validate
from acpqe.dynamic_prompt_expansion import expand
from llm import Settings,GenerationResult
from backend.service import Service
from memory.database import Database

ROOT=Path(__file__).resolve().parents[1]


class TestOnlyRuntime:
    def __init__(self):
        self.calls=0

    def tokenize(self,text,special=False):
        return list(text.encode("utf-8")[::3])

    def generate(self,messages,purpose="answer"):
        self.calls+=1
        prompt=messages[0]["content"]
        if "current" in prompt and "next_intent" in prompt:
            output='{"current":"clarify","next_intent":"practice","confidence":0.8}'
        elif "TAM ÜÇ" in prompt:
            output=json.dumps([{"label":"İkili arama örneği çöz","intent":"practice"},
                {"label":"Algoritmanın avantajlarını karşılaştır","intent":"compare"},
                {"label":"Arama adımlarını kısa özetle","intent":"summarize"}],ensure_ascii=False)
        else:
            output="İkili arama, sıralı dizide arama aralığını yarıya indirir."
        return GenerationResult(output,{"finish_reason":"stop","fixture_only":True})


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.settings=Settings.load(ROOT/"config.example.json")
        self.model=TestOnlyRuntime()
        self.db=Database(Path(self.tmp.name),self.settings)
        self.s=Service(self.db,self.model,self.settings)
        self.cid=self.s.create(True)["id"]
        self.query="İkili arama nedir?"

    def first(self,key=None):
        return self.s.turn(self.cid,key or uuid4().hex,query=self.query)

    def test_full_cycle_and_trace(self):
        first=self.first()
        self.assertEqual(first["status"],"complete")
        self.assertEqual(len(first["suggestions"]),3)
        selected=first["suggestions"][0]
        second=self.s.turn(self.cid,uuid4().hex,suggestion_id=selected["id"])
        self.assertIn(selected["label"],second["expanded_prompt"]["text"])
        self.assertLessEqual(second["expanded_prompt"]["token_count"],self.settings.MAX_PROMPT_TOKENS)
        self.assertEqual(len(second["suggestions"]),3)
        exp=self.s.export(self.cid)
        self.assertEqual(len(exp["turns"]),2)
        self.assertEqual(len([e for e in exp["behavior_events"] if e["event_type"]=="click"]),1)

    def test_idempotency(self):
        key=uuid4().hex
        a=self.first(key)
        count=self.model.calls
        self.assertEqual(a,self.first(key))
        self.assertEqual(self.model.calls,count)
        with self.assertRaisesRegex(PipelineError,"IDEMPOTENCY_KEY_CONFLICT"):
            self.s.turn(self.cid,key,query="Different")

    def test_context_policy_applies_and_is_idempotent(self):
        key=uuid4().hex
        policy={"mode":"adaptive","min_tokens":128,"max_tokens":600,
                "priority":"history","history_messages":0}
        a=self.s.turn(self.cid,key,query=self.query,context_policy=policy)
        self.assertEqual(a["status"],"complete")
        self.assertEqual(a["context_fidelity"]["allocation"]["policy"],policy)
        self.assertLessEqual(a["context_fidelity"]["packed_context_tokens"],600)
        self.assertEqual(a,self.s.turn(self.cid,key,query=self.query,context_policy=policy))
        with self.assertRaisesRegex(PipelineError,"IDEMPOTENCY_KEY_CONFLICT"):
            self.s.turn(self.cid,key,query=self.query,context_policy={**policy,"max_tokens":800})

    def test_named_context_strategy_roundtrip_and_conflict(self):
        from acpqe.context_policy import ContextPolicy
        key=uuid4().hex
        fast=ContextPolicy.from_strategy("fast").as_dict()
        a=self.s.turn(self.cid,key,query=self.query,context_policy=fast)
        self.assertEqual(a["status"],"complete")
        self.assertEqual(a["context_fidelity"]["allocation"]["policy"],fast)
        self.assertEqual(a,self.s.turn(self.cid,key,query=self.query,context_policy=fast))
        with self.assertRaisesRegex(PipelineError,"INVALID_CONTEXT_POLICY"):
            self.s.turn(self.cid,uuid4().hex,query=self.query,context_policy={**fast,"max_tokens":900})
        with self.assertRaisesRegex(PipelineError,"IDEMPOTENCY_KEY_CONFLICT"):
            self.s.turn(self.cid,key,query=self.query,
                        context_policy=ContextPolicy.from_strategy("balanced").as_dict())

    def test_stale_and_isolation(self):
        sid=self.first()["suggestions"][0]["id"]
        other=self.s.create(False)["id"]
        with self.assertRaisesRegex(PipelineError,"SUGGESTION_NOT_FOUND"):
            self.s.turn(other,uuid4().hex,suggestion_id=sid)
        self.first()
        with self.assertRaisesRegex(PipelineError,"STALE_SUGGESTION"):
            self.s.turn(self.cid,uuid4().hex,suggestion_id=sid)

    def test_no_consent(self):
        cid=self.s.create(False)["id"]
        first=self.s.turn(cid,uuid4().hex,query=self.query)
        self.assertEqual(self.s.export(cid)["behavior_events"],[])
        with self.assertRaisesRegex(PipelineError,"LEARNING_CONSENT_REQUIRED"):
            self.s.feedback(cid,first["suggestions"][0]["id"],1)

    def test_reset_and_delete(self):
        first=self.first()
        self.s.feedback(self.cid,first["suggestions"][0]["id"],1)
        self.assertEqual(self.s.reset(self.cid)["learning_epoch"],1)
        self.assertEqual(self.s.delete(self.cid),{"deleted":True})
        with self.assertRaisesRegex(PipelineError,"CONVERSATION_NOT_FOUND"):
            self.s.get(self.cid)
        with self.db.transaction() as c:
            self.assertEqual(c.execute("PRAGMA foreign_key_check").fetchall(),[])
            self.assertEqual(c.execute("SELECT COUNT(*) FROM messages").fetchone()[0],0)

    def test_ranking_changes_with_local_statistics(self):
        rows=[{"id":"u","role":"user","content":self.query},{"id":"a","role":"assistant","content":"Arama örneği"}]
        snap=build_context(rows,self.model,self.settings)
        intent=IntentResult("clarify","practice",.8,{},"fixture")
        candidates=[CandidateQuery("1","İkili arama örneği","practice","fixture"),
                    CandidateQuery("2","Arama farkları","compare","fixture"),
                    CandidateQuery("3","Arama özeti","summarize","fixture")]
        baseline=rank(candidates,snap,intent,{})
        events=[{"intent":"compare","event_type":"impression"}]*10+[{"intent":"compare","event_type":"click"}]*10
        learned=rank(candidates,snap,intent,summarize(events))
        self.assertNotEqual(next(x.score for x in baseline if x.candidate.id=="2"),
                            next(x.score for x in learned if x.candidate.id=="2"))
        self.assertEqual({r.candidate.id for r in learned},{"1","2","3"})

    def test_candidate_schema_and_risky_output(self):
        snap=build_context([{"id":"u","role":"user","content":self.query},
            {"id":"a","role":"assistant","content":"Arama algoritması"}],self.model,self.settings)
        with self.assertRaisesRegex(PipelineError,"THREE_CANDIDATES_REQUIRED"):
            validate([],snap,self.model,self.settings,"fixture")
        with self.assertRaisesRegex(PipelineError,"CANDIDATE_CONTENT_INVALID"):
            validate([{"label":"Dosyayı sil","intent":"practice"},{"label":"Arama özeti","intent":"summarize"},
                      {"label":"Arama farkı","intent":"compare"}],snap,self.model,self.settings,"fixture")

    def test_budget_keeps_expansion_task(self):
        snap=build_context([{"id":"u","role":"user","content":self.query},
            {"id":"a","role":"assistant","content":"a"*10000}],self.model,self.settings)
        p=expand(CandidateQuery("1","İkili arama örneği","practice","fixture"),snap,self.model,self.settings)
        self.assertIn("İkili arama örneği",p.text)
        self.assertLessEqual(p.token_count,self.settings.MAX_PROMPT_TOKENS)


if __name__=="__main__":
    unittest.main()
