import unittest
from acpqe.context_policy import ContextPolicy


class ContextPolicyTests(unittest.TestCase):
    def test_default_preserves_ceiling(self):
        self.assertEqual(ContextPolicy().allocate(1536, 20, 30, 0), 1200)

    def test_adaptive_short_and_long(self):
        p = ContextPolicy(mode="adaptive")
        self.assertLess(p.allocate(1200, 20, 30, 0), p.allocate(1200, 500, 800, 0))

    def test_runtime_limit_overrides_user_floor(self):
        self.assertEqual(ContextPolicy(mode="adaptive").allocate(100, 1000, 1000, 0), 100)

    def test_constraints_and_references_increase_target(self):
        p = ContextPolicy(mode="adaptive")
        a = p.allocate(1200, 100, 100, 0)
        self.assertGreater(p.allocate(1200, 100, 100, 200), a)
        self.assertGreater(p.allocate(1200, 100, 100, 0, True), a)

    def test_invalid_settings(self):
        for kwargs in ({"min_tokens": 900, "max_tokens": 500}, {"max_tokens": 1201},
                       {"history_messages": 13}, {"history_messages": True}, {"priority": "unsafe"}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                ContextPolicy(**kwargs)

    def test_zero_history_disables_reference_allowance(self):
        p = ContextPolicy(mode="adaptive", history_messages=0)
        self.assertEqual(p.allocate(1200, 100, 100, 0, True), p.allocate(1200, 100, 100, 0))
