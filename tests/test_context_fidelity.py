"""Pure deterministic evidence tests, not native tokenizer or model acceptance."""
import json
import unittest
from acpqe.context_fidelity import (assess, detect_constraints, FidelityError,
                                    protected_hash, require_protected, verify_snapshot)


def tokenize(text, special=False):
    return list(text.encode("utf-8"))


def sample():
    rows = [{"id":"h", "role":"user", "content":"Önce AVL ağacı."},
            {"id":"u", "role":"user", "content":"İkili aramayı açıkla. Sadece Python kullan."},
            {"id":"a", "role":"assistant", "content":"Dizi sıralıdır. Örnek eksik."}]
    data = {"current_query":"İkili aramayı açıkla.", "constraints":["Sadece Python kullan."],
            "answer":"Dizi sıralıdır.", "history":[]}
    return rows, data


def audit(rows, data):
    return assess(rows, data, json.dumps(data, ensure_ascii=False), tokenize)


class FidelityTests(unittest.TestCase):
    def test_exact_constraint_and_partial_answer(self):
        rows, data = sample()
        result = audit(rows, data)
        self.assertEqual(result["constraint_recall"], 1)
        self.assertEqual(result["query_units"]["recall"], 1)
        self.assertEqual(result["answer_units"]["recall"], .5)
        self.assertFalse(result["semantic_fidelity_measured"])
        self.assertFalse(result["model_compliance_measured"])

    def test_missing_constraint_even_if_answer_mentions_it(self):
        rows, data = sample()
        data["constraints"] = []
        data["answer"] = "Sadece Python kullan."
        with self.assertRaisesRegex(FidelityError, "CONTEXT_CONSTRAINTS_CHANGED"):
            audit(rows, data)

    def test_negation_changed(self):
        rows, data = sample()
        data["constraints"] = ["Python kullanma."]
        with self.assertRaisesRegex(FidelityError, "CONTEXT_CONSTRAINTS_CHANGED"):
            audit(rows, data)

    def test_no_constraints_is_not_perfect_recall(self):
        rows, data = sample()
        rows[-2]["content"] = data["current_query"]
        data["constraints"] = []
        self.assertIsNone(audit(rows, data)["constraint_recall"])

    def test_non_extractive_answer_rejected(self):
        rows, data = sample()
        data["answer"] = "Dizi sıralı değildir."
        with self.assertRaisesRegex(FidelityError, "CONTEXT_NON_EXTRACTIVE_TEXT"):
            audit(rows, data)

    def test_history_source_and_role(self):
        rows, data = sample()
        data["history"] = [{"id":"h", "role":"assistant", "content":"Önce AVL ağacı."}]
        with self.assertRaisesRegex(FidelityError, "CONTEXT_HISTORY_SOURCE_INVALID"):
            audit(rows, data)

    def test_expansion_can_drop_optional_not_protected(self):
        _, data = sample()
        signature = protected_hash(data)
        data["answer"] = ""
        require_protected(data, signature)
        data["current_query"] = "Başka konu."
        with self.assertRaisesRegex(FidelityError, "CONTEXT_PROTECTED_FIELDS_CHANGED"):
            require_protected(data, signature)

    def test_summary_tamper(self):
        rows, data = sample()
        packed = json.dumps(data, ensure_ascii=False)
        evidence = assess(rows, data, packed, tokenize)
        verify_snapshot(data, packed, evidence)
        with self.assertRaisesRegex(FidelityError, "CONTEXT_SUMMARY_HASH_MISMATCH"):
            verify_snapshot(data, packed + " ", evidence)

    def test_negative_savings_and_partial_goal_are_visible(self):
        rows, data = sample()
        data["current_query"] = "İkili"
        result = audit(rows, data)
        self.assertLess(result["token_delta"], 0)
        self.assertFalse(result["first_query_unit_retained"])
        self.assertEqual(result["query_units"]["recall"], .5)

    def test_duplicate_constraints(self):
        self.assertEqual(detect_constraints("Sadece Python kullan. Sadece Python kullan."),
                         ["Sadece Python kullan."])


if __name__ == "__main__":
    unittest.main()
