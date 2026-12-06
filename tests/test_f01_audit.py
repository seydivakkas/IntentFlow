"""Regression tests without model weights or native runtime; not F01 acceptance."""
import subprocess
import sys
import unittest
from pathlib import Path
from llm.acceptance import evaluate_runs

ROOT = Path(__file__).resolve().parents[1]


class OfflineAuditTests(unittest.TestCase):
    def test_guard_blocks_before_resolution_and_allows_loopback(self):
        code = '''import socket
from llm.offline import install_guard, blocked_attempts
install_guard()
install_guard()
with socket.socket() as s, socket.socket(type=socket.SOCK_DGRAM) as udp:
    checks = [lambda: s.connect(('example.invalid', 443)),
              lambda: s.connect_ex(('192.0.2.1', 443)),
              lambda: udp.sendto(b'x', ('example.invalid', 53)),
              lambda: s.bind(('0.0.0.0', 0)),
              lambda: socket.getaddrinfo('example.invalid', 443),
              lambda: socket.getaddrinfo('127.0.0.1', 'https'),
              lambda: socket.getnameinfo(('127.0.0.1', 80), 0)]
    if hasattr(udp, 'sendmsg'):
        checks.append(lambda: udp.sendmsg([b'x'], [], 0, ('example.invalid', 53)))
    for call in checks:
        try:
            call()
        except PermissionError:
            pass
        else:
            raise AssertionError('network not blocked')
    assert blocked_attempts() == len(checks)
    assert socket.getaddrinfo('127.0.0.1', 8000)
    s.bind(('127.0.0.1', 0))
    s.listen(1)
    with socket.socket() as client:
        client.connect(s.getsockname())
        peer, _ = s.accept()
        with peer:
            client.sendall(b'ok')
            assert peer.recv(2) == b'ok'
'''
        subprocess.run([sys.executable, "-c", code], cwd=ROOT, check=True, timeout=10)


class AcceptanceTests(unittest.TestCase):
    def setUp(self):
        self.run = {"latency_ms": 100, "finish_reason": "stop",
                    "peak_rss_bytes_sampled": 1024, "peak_vram_bytes_sampled": None}

    def test_success_is_not_real_acceptance(self):
        result = evaluate_runs([self.run], 200, 0, False)
        self.assertTrue(result["automated_checks_passed"])
        self.assertTrue(result["real_acceptance"].startswith("pending"))

    def test_latency_network_truncation_and_missing_gpu_fail(self):
        result = evaluate_runs([{**self.run, "finish_reason": "length"}], 50, 1, True)
        self.assertEqual(set(result["failed_checks"]), {"PYTHON_NETWORK_ATTEMPT",
            "P95_TARGET_EXCEEDED", "INCOMPLETE_GENERATION", "GPU_MEMORY_EVIDENCE_MISSING"})
        self.assertFalse(result["automated_checks_passed"])

    def test_missing_rss_fails(self):
        result = evaluate_runs([{**self.run, "peak_rss_bytes_sampled": 0}], 200, 0, False)
        self.assertIn("RSS_EVIDENCE_MISSING", result["failed_checks"])

    def test_invalid_latency(self):
        with self.assertRaises(ValueError):
            evaluate_runs([{**self.run, "latency_ms": float('nan')}], 200, 0, False)


if __name__ == "__main__":
    unittest.main()
