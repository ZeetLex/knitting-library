"""Run durable guide scenarios with a private DB in a fresh interpreter."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class GuidedIntegrationTests(unittest.TestCase):
    def test_guided_scenarios(self):
        backend = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as directory:
            env = {**os.environ, 'PYTHONPATH': str(backend), 'KNITTING_DATA_DIR': directory + '/data', 'KNITTING_LOG_DIR': directory + '/logs'}
            result = subprocess.run([sys.executable, str(backend / 'tests/guided_scenarios.py')], env=env, capture_output=True, text=True, timeout=90)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
