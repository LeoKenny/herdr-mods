# herdr-move-tab: the script is valid Python, and its command line answers.

import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "..", "services", "move-tab", "herdr-move-tab")


class HerdrMoveTab(unittest.TestCase):
    def test_compiles(self):
        with open(SCRIPT, encoding="utf-8") as f:
            compile(f.read(), SCRIPT, "exec")

    def test_help_answers(self):
        r = subprocess.run([sys.executable, "-I", SCRIPT, "--help"], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("usage: herdr-move-tab", r.stdout)


if __name__ == "__main__":
    unittest.main()
