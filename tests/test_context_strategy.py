import unittest
from acpqe.context_policy import ContextPolicy, PRESETS


class StrategyTests(unittest.TestCase):
    def test_named_presets(self):
        for name, expected in PRESETS.items():
            p = ContextPolicy.from_strategy(name)
            self.assertEqual((p.mode,p.min_tokens,p.max_tokens,p.priority,p.history_messages), expected)
            self.assertEqual(ContextPolicy(**p.as_dict()), p)

    def test_profiles_have_distinct_caps(self):
        values = [ContextPolicy.from_strategy(name).allocate(1536, 700, 800, 200, True)
                  for name in ("fast", "balanced", "fidelity")]
        self.assertEqual(values, [512, 900, 1200])

    def test_runtime_cap_wins(self):
        for name in PRESETS:
            self.assertEqual(ContextPolicy.from_strategy(name).allocate(100, 700, 800, 200),100)

    def test_named_profile_cannot_be_mislabeled(self):
        with self.assertRaisesRegex(ValueError,"CONTEXT_STRATEGY_MISMATCH"):
            ContextPolicy(**{**ContextPolicy.from_strategy("fast").as_dict(),"max_tokens":900})

    def test_unknown_profile_rejected(self):
        for name in ("invalid", "custom", None, []):
            with self.subTest(name=name), self.assertRaises(ValueError):
                ContextPolicy.from_strategy(name)
        with self.assertRaises(ValueError):
            ContextPolicy(strategy="unknown")

    def test_custom_and_legacy_roundtrip(self):
        p=ContextPolicy(mode="adaptive",min_tokens=128,max_tokens=640,priority="history",
                        history_messages=4,strategy="custom")
        self.assertEqual(ContextPolicy(**p.as_dict()),p)
        self.assertNotIn("strategy",ContextPolicy().as_dict())

    def test_presets_not_mutable(self):
        with self.assertRaises(TypeError):
            PRESETS["fast"] = ("fixed",128,1200,"history",12)
