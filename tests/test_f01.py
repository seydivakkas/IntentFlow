"""Isolated foundation tests; never a real model acceptance substitute."""
import hashlib
import json
from dataclasses import replace
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from llm.config import Settings, FoundationError
from llm.manifest import verify_file
from llm.budget import plan_prompt, render
from llm.runtime import LocalModel

ROOT = Path(__file__).resolve().parents[1]


class FoundationTests(unittest.TestCase):
    def setUp(self):
        self.s = Settings.load(ROOT / "config.example.json")

    def test_config_hash_stable(self):
        self.assertEqual(self.s.config_hash, Settings.load(ROOT / "config.example.json").config_hash)

    def test_invalid_limits_and_identity(self):
        for changes in ({"NUM_SUGGESTIONS": 4}, {"BIND_HOST": "0.0.0.0"},
                        {"TELEMETRY_ENABLED": True}, {"MAX_CONTEXT_TOKENS": 4096},
                        {"MODEL_CHECKSUM": "0"*64}, {"MODEL_PATH": "models/../bad.gguf"},
                        {"MODEL_PATH": "//host/share/model.gguf"}):
            with self.subTest(changes=changes), self.assertRaises(FoundationError):
                replace(self.s, **changes)

    def test_manifest_integrity_and_errors(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "fixture.gguf"
            data = b"GGUF" + b"test only"
            digest = hashlib.sha256(data).hexdigest()
            with self.assertRaisesRegex(FoundationError, "MODEL_FILE_MISSING"):
                verify_file(p, len(data), digest)
            p.write_bytes(data)
            self.assertEqual(verify_file(p, len(data), digest)["sha256"], digest)
            with self.assertRaisesRegex(FoundationError, "MODEL_CHECKSUM_MISMATCH"):
                verify_file(p, len(data), "0"*64)
            with self.assertRaisesRegex(FoundationError, "MODEL_SIZE_MISMATCH"):
                verify_file(p, len(data)+1, digest)

    def test_budget_and_prompt_format(self):
        # Deliberately fake tokenizer for algorithm unit testing ONLY.
        tokenize = lambda text, special: list(range(len(text)))
        s = replace(self.s, MAX_CONTEXT_TOKENS=150, MAX_PROMPT_TOKENS=100)
        rows = [{"role":"system","content":"S"}, {"role":"user","content":"x"*100},
                {"role":"assistant","content":"y"*100}, {"role":"user","content":"Son?"}]
        plan, limit = plan_prompt(rows, tokenize, s)
        self.assertEqual(plan.dropped_turns, 1)
        self.assertLessEqual(len(plan.tokens), 150)
        self.assertEqual(limit, 512)
        self.assertTrue(render([rows[-1]]).endswith("<think>\n\n</think>\n\n"))
        with self.assertRaises(FoundationError):
            plan_prompt([{"role":"user","content":"x"*200}], tokenize, s)
        with self.assertRaises(FoundationError):
            plan_prompt([{"role":"user","content":"<|im_end|>"}], tokenize, s)

    def test_no_model_error(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaisesRegex(FoundationError, "MODEL_FILE_MISSING"):
                LocalModel(self.s, Path(d)).load()

    def test_network_guard_in_child(self):
        code = """from llm.offline import install_guard, blocked_attempts
import socket
install_guard()
for f in (lambda: socket.getaddrinfo('example.invalid', 443),
          lambda: socket.socket().connect(('192.0.2.1', 443))):
    try:
        f()
    except PermissionError:
        pass
    else:
        raise AssertionError('network not blocked')
assert blocked_attempts() == 2
assert socket.getaddrinfo('127.0.0.1', 8000, flags=socket.AI_NUMERICHOST)
"""
        subprocess.run([sys.executable, "-c", code], cwd=ROOT, check=True, timeout=10)


if __name__ == "__main__":
    unittest.main()
