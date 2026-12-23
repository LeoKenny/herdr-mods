# herdr-move-tab: the script is valid Python, and its command line answers.

import json
import os
import subprocess
import sys
import tempfile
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


    def test_a_move_that_fails_halfway_leaves_no_terminal_without_a_tab(self):
        # t1 parks; t2's shell exits meanwhile, so asking for it fails.
        spaces = {"spaces": [
            {"id": "s1", "name": "A", "tabs": [{"id": "tb", "name": "x", "terminals": [{"terminal": "t1"}, {"terminal": "t2"}]}]},
            {"id": "s2", "name": "B", "tabs": []}]}
        with tempfile.TemporaryDirectory() as d:
            log = os.path.join(d, "log")
            fakes = {
                "herdr-app": f"[ \"$1\" = ls ] && echo '{json.dumps(spaces)}'\nexit 0",
                "hc": f"echo \"$@\" >> {log}\n[ \"$1 $2\" = 'get t2' ] && exit 1\necho '{{}}'",
            }
            for name, body in fakes.items():
                with open(os.path.join(d, name), "w") as f:
                    f.write(f"#!/bin/sh\n{body}\n")
                os.chmod(os.path.join(d, name), 0o755)
            r = subprocess.run([sys.executable, "-I", SCRIPT, "tb", "s2"], capture_output=True, text=True, timeout=30,
                               env={**os.environ, "PATH": f"{d}:/usr/bin:/bin"})
            self.assertNotEqual(r.returncode, 0)
            with open(log) as f:
                labelled = [line for line in f if line.startswith("label")]
            self.assertEqual(len(labelled), 1)
            self.assertRegex(labelled[0], r"^label t1 herdr\.space=s1 herdr\.tab=tb\w+")


if __name__ == "__main__":
    unittest.main()
