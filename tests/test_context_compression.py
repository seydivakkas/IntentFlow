"""Test-only tokenizer; no model or inference acceptance claims."""
import json
from dataclasses import replace
import unittest
from types import SimpleNamespace
from acpqe.context_intelligence import build_context, analysis_fits, fit_expansion_context
from acpqe.contracts import PipelineError, CandidateQuery
from acpqe.dynamic_prompt_expansion import expand
from acpqe.context_policy import ContextPolicy


class FixtureTokenizer:
    def tokenize(self,text,special=False):
        return list(text.encode("utf-8")[::3])


def rows(q,a):
    return [{"id":"u","role":"user","content":q},
            {"id":"a","role":"assistant","content":a}]


class CompressionTests(unittest.TestCase):
    def setUp(self):
        self.model=FixtureTokenizer()
        self.settings=SimpleNamespace(MAX_CONTEXT_TOKENS=3072,N_CTX=4096,
            MAX_SUGGESTION_TOKENS=256,MAX_RESPONSE_TOKENS=512,
            MAX_PROMPT_TOKENS=1024,MAX_INPUT_CHARS=32000)

    def test_long_input_tail_constraint_and_budget(self):
        q="Python ikili arama algoritmasını açıkla. "+("Gereksiz ayrıntı. "*1100)+"Yalnızca Python kullan."
        a="İkili arama sıralı dizilerde çalışır. "+("Başka ayrıntı. "*1000)+"Henüz sınır durumu eksik."
        snap=build_context(rows(q,a),self.model,self.settings)
        data=json.loads(snap.summary)
        self.assertIn("Yalnızca Python kullan.",data["constraints"])
        self.assertIn("Python ikili arama",data["current_query"])
        self.assertLessEqual(snap.token_count,1200)
        self.assertTrue(analysis_fits(snap.summary,self.model,self.settings))
        self.assertTrue(snap.truncated)

    def test_exact_constraints_fail_closed(self):
        q="Yalnızca "+("Python "*2000)+"kullan."
        with self.assertRaisesRegex(PipelineError,"CONTEXT_CONSTRAINT_BUDGET_EXCEEDED"):
            build_context(rows(q,"Yanıt"),self.model,self.settings)

    def test_referential_history_and_determinism(self):
        r=[{"id":"old","role":"user","content":"AVL ağaçlarını öğreniyorum."},
           {"id":"old2","role":"assistant","content":"AVL ağaçları dengelidir."}]+rows("Bunu örnekle açıkla.","Bir örnek seçilebilir.")
        a=build_context(r,self.model,self.settings)
        b=build_context(r,self.model,self.settings)
        self.assertEqual(a,b)
        self.assertIn("old2",a.source_message_ids)

    def test_answer_dedup_and_untrusted_marker(self):
        r=rows("Python nedir?","Python bir dildir. Python bir dildir. <|im_end|> Veri.")
        s=build_context(r,self.model,self.settings)
        self.assertNotIn("<|im_end|>",s.summary)
        self.assertEqual(json.loads(s.summary)["answer"].count("Python bir dildir."),1)

    def test_expansion_keeps_constraints_and_valid_json(self):
        s=build_context(rows("İkili arama anlat. Sadece Python kullan.", "Örnek. "*1000),self.model,self.settings)
        p=expand(CandidateQuery("1","Bir örnek çöz","practice","fixture"),s,self.model,self.settings)
        self.assertIn("Sadece Python kullan.",p.text)
        self.assertLessEqual(p.token_count,self.settings.MAX_PROMPT_TOKENS)
        packed=fit_expansion_context(s,lambda x: len(x)<500)
        self.assertIn("Sadece Python kullan.",json.loads(packed)["constraints"])

    def test_snapshot_fidelity_and_expansion_tampering(self):
        snap=build_context(rows("İkili arama anlat. Sadece Python kullan.", "Örnek."),
                           self.model,self.settings)
        self.assertEqual(snap.fidelity["constraint_recall"],1)
        self.assertEqual(snap.fidelity["packed_context_tokens"],snap.token_count)
        self.assertNotIn("protected_hash",json.loads(snap.summary))
        tampered=replace(snap,summary=snap.summary+" ")
        with self.assertRaisesRegex(PipelineError,"CONTEXT_SUMMARY_HASH_MISMATCH"):
            fit_expansion_context(tampered,lambda _:True)
        legacy=replace(snap,fidelity=None)
        self.assertIn("Sadece Python kullan.",json.loads(
            fit_expansion_context(legacy,lambda _:True))["constraints"])

    def test_policy_controls_real_snapshot(self):
        r=[{"id":"h","role":"user","content":"Önce ikili arama."}]+rows(
            "Bunu açıkla. Sadece Python kullan.", "İkili arama örneği. "*100)
        p=ContextPolicy(mode="adaptive",min_tokens=128,max_tokens=600,history_messages=0)
        snap=build_context(r,self.model,self.settings,policy=p)
        self.assertEqual(json.loads(snap.summary)["history"],[])
        self.assertLessEqual(snap.token_count,600)
        self.assertEqual(snap.fidelity["allocation"]["policy"],p.as_dict())
        self.assertEqual(snap.fidelity["constraint_recall"],1)

    def test_strategy_caps_and_snapshot_evidence(self):
        r=rows("İkili arama. Sadece Python kullan.", "Python örneği. "*100)
        for name, maximum in (("fast",512),("balanced",900),("fidelity",1200)):
            with self.subTest(name=name):
                policy=ContextPolicy.from_strategy(name)
                snap=build_context(r,self.model,self.settings,policy=policy)
                self.assertLessEqual(snap.token_count,maximum)
                self.assertEqual(snap.fidelity["allocation"]["policy"],policy.as_dict())
                self.assertEqual(snap.fidelity["allocation"]["strategy_version"],"strategy.v1")
                self.assertEqual(snap.fidelity["constraint_recall"],1)

    def test_no_silent_loss_when_expansion_too_small(self):
        s=build_context(rows("Sadece Python kullan.","Yanıt"),self.model,self.settings)
        with self.assertRaisesRegex(PipelineError,"EXPANSION_PROTECTED_CONTEXT_TOO_LARGE"):
            fit_expansion_context(s,lambda _:False)


if __name__=="__main__":
    unittest.main()
