import json
import tempfile
import unittest
from pathlib import Path

from intentflow import IntentFlow


class IntentFlowTests(unittest.TestCase):
    def test_analyze_predicts_intent_and_uses_context(self):
        result = IntentFlow().analyze(
            "Explain photosynthesis",
            context=["I am preparing a lesson for children."],
        )

        self.assertEqual(result.intent, "explain")
        self.assertGreater(result.confidence, 0.5)
        self.assertLess(result.confidence, 0.95)
        self.assertEqual(len(result.follow_up_queries), 3)
        self.assertIn("photosynthesis", result.follow_up_queries[0])
        self.assertIn("preparing a lesson", result.expanded_prompt)
        self.assertIn("likely intent is to explain", result.expanded_prompt)

    def test_learning_changes_intent_and_follow_up_ranking_after_reload(self):
        with tempfile.TemporaryDirectory() as directory:
            store = Path(directory) / "nested" / "feedback.json"
            IntentFlow(store).learn(
                "Help me organize a weekend garden project",
                intent="plan",
                accepted_suggestions=["Make a three-day garden schedule"],
            )

            engine = IntentFlow(store)
            result = engine.analyze("Help me organize a weekend garden project")

            self.assertEqual(result.intent, "plan")
            self.assertEqual(
                result.follow_up_queries[0],
                "Make a three-day garden schedule",
            )
            self.assertEqual(json.loads(store.read_text())["version"], 1)

    def test_invalid_persisted_feedback_is_ignored(self):
        with tempfile.TemporaryDirectory() as directory:
            store = Path(directory) / "feedback.json"
            store.write_text(
                json.dumps(
                    {
                        "version": 1,
                        "feedback": [
                            {
                                "query": "Explain gravity",
                                "intent": "explain",
                                "context": [None],
                            }
                        ],
                    }
                )
            )

            result = IntentFlow(store).analyze("Explain gravity")

            self.assertEqual(result.intent, "explain")

    def test_invalid_queries_and_intents_are_rejected(self):
        engine = IntentFlow()

        with self.assertRaises(ValueError):
            engine.analyze("  ")
        with self.assertRaises(ValueError):
            engine.analyze("Explain gravity", max_suggestions=-1)
        with self.assertRaises(ValueError):
            engine.learn("Explain gravity", intent="invent")

    def test_action_request_is_not_misclassified_as_explanation(self):
        result = IntentFlow().analyze("How do I fix the router?")

        self.assertEqual(result.intent, "solve")


if __name__ == "__main__":
    unittest.main()
