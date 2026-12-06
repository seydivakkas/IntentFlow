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
        self.requests=[]
        self.invalid_follow_ups=0

    def tokenize(self,text,special=False):
        return list(text.encode("utf-8")[::3])

    def generate(self,messages,purpose="answer"):
        self.calls+=1
        self.requests.append((purpose, messages))
        if purpose == "suggestions":
            if self.invalid_follow_ups:
                self.invalid_follow_ups-=1
                output="geçersiz JSON"
            else:
                output=json.dumps({"current":"clarify","next_intent":"practice","confidence":0.8,
                    "suggestions":[{"label":("Farklı bir diziyle arama simülasyonu yap" if len(self.requests)>2 else "İkili arama örneği çöz"),"intent":"practice"},
                    {"label":"Algoritmanın avantajlarını karşılaştır","intent":"compare"},
                    {"label":"Arama adımlarını kısa özetle","intent":"summarize"}]},ensure_ascii=False)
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
        self.assertEqual([r["stage"] for r in first["model_runs"]],["answer","follow_up"])
        self.assertEqual([p for p,_ in self.model.requests],["answer","suggestions"])
        data=json.loads(self.model.requests[-1][1][-1]["content"])
        self.assertEqual(data["current_query"],self.query)
        self.assertEqual(data["answer"],first["messages"][-1]["content"])
        selected=first["suggestions"][0]
        second=self.s.turn(self.cid,uuid4().hex,suggestion_id=selected["id"])
        self.assertIn(selected["label"],second["expanded_prompt"]["text"])
        self.assertLessEqual(second["expanded_prompt"]["token_count"],self.settings.MAX_PROMPT_TOKENS)
        self.assertEqual(len(second["suggestions"]),3)
        self.assertEqual([p for p,_ in self.model.requests],
                         ["answer","suggestions","expanded_prompt","suggestions"])
        exp=self.s.export(self.cid)
        self.assertEqual(len(exp["turns"]),2)
        self.assertEqual(len([e for e in exp["behavior_events"] if e["event_type"]=="click"]),1)

    def test_invalid_follow_up_retries_once_then_uses_contextual_fallback(self):
        self.model.invalid_follow_ups=2
        first=self.first()
        self.assertEqual([r["stage"] for r in first["model_runs"]],
                         ["answer","follow_up","follow_up_retry"])
        self.assertEqual(self.model.calls,3)
        self.assertEqual(len(first["suggestions"]),3)
        self.assertTrue(all(c["source"].startswith("contextual_fallback:") for c in first["suggestions"]))
        self.assertEqual(first["messages"][-1]["role"],"assistant")

    def test_follow_up_can_fail_without_losing_answer(self):
        self.model.invalid_follow_ups=2
        turn=self.s.turn(self.cid,uuid4().hex,query="What are search bounds?")
        self.assertEqual(turn["status"],"suggestions_failed")
        self.assertEqual(turn["suggestions"],[])
        self.assertTrue(turn["messages"][-1]["content"])
        self.assertEqual(self.s.get(self.cid)["latest"]["turn_id"],turn["turn_id"])
        self.assertEqual(self.model.calls,3)

    def test_idempotency(self):
        key=uuid4().hex
        a=self.first(key)
        count=self.model.calls
        self.assertEqual(a,self.first(key))
        self.assertEqual(self.model.calls,count)
        with self.assertRaisesRegex(PipelineError,"IDEMPOTENCY_KEY_CONFLICT"):
            self.s.turn(self.cid,key,query="Different")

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
