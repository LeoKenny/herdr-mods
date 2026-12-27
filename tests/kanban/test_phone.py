"""The board on the phone (mods/kanban/collie): each tap goes through the real `kanban` command, in a home of its own.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..")
PROGRAM = os.path.join(ROOT, "mods", "kanban", "collie", "kanban", "program.py")
KANBAN = os.path.realpath(os.path.join(ROOT, "services", "kanban", "kanban"))


def buttons(nodes):
    for n in nodes:
        if n["kind"] == "button":
            yield n["attrs"]
        yield from buttons(n.get("kids") or [])


class Phone(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = tmp.name
        self.state = os.path.join(self.home, "state")
        # Without `hc` there: no other machine, and no terminal that Accept or Delete could end.
        self.env = {"HOME": self.home, "HERDR_APP_HOME": os.path.join(self.home, "app"), "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}
        os.makedirs(os.path.join(self.home, ".local", "bin"))
        os.symlink(KANBAN, os.path.join(self.home, ".local", "bin", "kanban"))

    def board(self, *args):
        r = subprocess.run([sys.executable, "-I", KANBAN, "board", "--space=sp1", "--json", *args], env=self.env, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return json.loads(r.stdout)

    def page(self, trigger=None):
        """The Page after a tap: its nodes and what it asks for."""
        r = subprocess.run([sys.executable, PROGRAM], env=self.env, capture_output=True, text=True,
                           input=json.dumps({"trick": {"state": self.state}, "trigger": trigger}))
        self.assertEqual(r.returncode, 0, r.stderr)
        answer = json.loads(r.stdout)
        return answer["parts"][0]["view"], answer["asks"]

    def tap(self, view, label):
        """Taps the button with this label, which must be there and usable."""
        b = next((b for b in buttons(view) if b["label"] == label), None)
        self.assertIsNotNone(b, f"no {label} in {[b['label'] for b in buttons(view)]}")
        self.assertNotIn("disabled", b)
        return self.page({"kind": "tap", "intent": b["intent"], "value": b.get("value")})

    def ended(self):
        """Waits for what runs in the background; returns how it ended."""
        folder = os.path.join(self.state, "jobs")
        for _ in range(200):
            for name in os.listdir(folder):
                with open(os.path.join(folder, name)) as f:
                    text = f.read()
                if text and "ended" in (job := json.loads(text)):
                    return job
            time.sleep(0.05)
        self.fail("the job didn't end")

    def test_a_card_is_opened_and_accepted(self):
        self.board("add", "--column=ideas", "--", "Fix the door")
        self.board("move", "1", "review")
        view, _ = self.tap(self.page()[0], "Open")   # the board
        view, _ = self.tap(view, "Open")             # its only card
        self.assertIn("#1 Fix the door", json.dumps(view))
        self.tap(view, "Accept")
        job = self.ended()
        self.assertTrue(job["ok"], job["text"])
        self.assertEqual(self.board("show", "1")["column"], "done")

    def test_a_card_is_deleted_from_its_settings(self):
        self.board("add", "--column=ideas", "--", "Keep me")
        self.board("add", "--column=tasks", "--", "Drop me")
        self.page({"kind": "tap", "intent": "go", "value": json.dumps({"m": None, "s": "sp1", "c": 2})})
        view, _ = self.tap(self.page()[0], "Card settings")
        self.tap(view, "Delete card")
        self.assertEqual([c["id"] for c in self.board("ls")["cards"]], [1])

    def test_a_typed_answer_becomes_an_idea(self):
        self.board("add", "--column=ideas", "--", "First")
        view, _ = self.tap(self.page()[0], "Open")
        _, asks = self.tap(view, "New idea")
        self.page({"kind": "tap", "node": f"asks/{asks[0]['key']}", "intent": "answer", "value": {"text": "Second\nwith more"}})
        card = next(c for c in self.board("ls")["cards"] if c["title"] == "Second")
        self.assertEqual((card["column"], card["description"]), ("ideas", "with more"))


if __name__ == "__main__":
    unittest.main()
