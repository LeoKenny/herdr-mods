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


# Both commands, over one state file: the app shows duat's ids with a "duat/" prefix, the labels on
# a terminal hold them bare, and a tab is whatever the labels say. A command line that starts with one
# in "fail" exits 1. The park of a terminal in "late" finishes only after that many more reads of it.
FAKE = r'''
import json, os, sys
path = os.environ["STATE"]
state = json.load(open(path))
argv = [os.path.basename(sys.argv[0])] + sys.argv[1:]
state["calls"].append(argv)
terms = state["terminals"]
code = 0
if any(" ".join(argv).startswith(f) for f in state["fail"]):
    code = 1
elif argv[:2] == ["herdr-app", "ls"]:
    spaces = {i: {"id": i, "name": i, "machine": m, "tabs": {}} for i, m in state["spaces"].items()}
    for term, labels in terms.items():
        if "herdr.tab" not in labels:
            continue
        pre = term[:term.index("/") + 1] if "/" in term else ""
        space, tab = pre + labels["herdr.space"], pre + labels["herdr.tab"]
        s = spaces.setdefault(space, {"id": space, "name": space, "machine": pre[:-1] or None, "tabs": {}})
        s["tabs"].setdefault(tab, {"id": tab, "name": "1", "terminals": []})["terminals"].append({"terminal": term})
    print(json.dumps({"spaces": [{**s, "tabs": list(s["tabs"].values())} for s in spaces.values()]}))
elif argv[:3] == ["herdr-app", "do", "terminal.park"]:
    if argv[4] not in state["late"]:
        terms[argv[4]] = {}
elif argv[:2] == ["hc", "get"]:
    if argv[2] in state["late"] and ["herdr-app", "do", "terminal.park", "--terminal", argv[2]] in state["calls"]:
        state["late"][argv[2]] -= 1
        if state["late"][argv[2]] < 0:
            del state["late"][argv[2]]
            terms[argv[2]] = {}
    print(json.dumps({"labels": terms[argv[2]]}))
elif argv[:2] == ["hc", "label"]:
    terms[argv[2]].update(a.split("=", 1) for a in argv[3:])
json.dump(state, open(path, "w"))
sys.exit(code)
'''


def move(tab, dest, fail=(), late=None):
    """Run the script against the fakes; its result and the state they end in."""
    state = {
        "spaces": {"sp1": None, "sp2": None, "duat/sp3": "duat", "duat/sp4": "duat", "mark1/sp5": "mark1"},
        "terminals": {
            "t1": {"herdr.space": "sp1", "herdr.tab": "tb1"},
            "duat/t1": {"herdr.space": "sp3", "herdr.tab": "tb3"},
            "duat/t2": {"herdr.space": "sp3", "herdr.tab": "tb3"},
        },
        "fail": list(fail),
        "late": dict(late or {}),
        "calls": [],
    }
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "state")
        with open(path, "w") as f:
            json.dump(state, f)
        for name in ("herdr-app", "hc"):
            with open(os.path.join(d, name), "w") as f:
                f.write(f"#!{sys.executable} -I\n{FAKE}")
            os.chmod(os.path.join(d, name), 0o755)
        r = subprocess.run([sys.executable, "-I", SCRIPT, tab, dest], capture_output=True, text=True, timeout=60,
                           env={**os.environ, "STATE": path, "PATH": f"{d}:/usr/bin:/bin"})
        with open(path) as f:
            return r, json.load(f)


class Machines(unittest.TestCase):
    def moved(self, tab, dest):
        r, state = move(tab, dest)
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout), state

    def selected(self, state):
        return [c[2:] for c in state["calls"] if c[:2] == ["herdr-app", "do"] and c[2].endswith(".select")]

    def test_a_remote_tab_to_a_space_of_its_machine(self):
        out, state = self.moved("duat/tb3", "duat/sp4")
        self.assertEqual(out["space"], "duat/sp4")
        self.assertRegex(out["tab"], r"^duat/tb[0-9a-f]{32}$")
        self.assertEqual(out["terminals"], ["duat/t1", "duat/t2"])
        labels = {"herdr.space": "sp4", "herdr.tab": out["tab"][len("duat/"):]}
        self.assertEqual([state["terminals"][t] for t in out["terminals"]], [labels, labels])
        self.assertEqual(self.selected(state), [["space.select", "--id", "duat/sp4"], ["tab.select", "--id", out["tab"]]])

    def test_a_remote_tab_to_a_new_space(self):
        out, state = self.moved("duat/tb3", "new")
        self.assertRegex(out["space"], r"^duat/sp[0-9a-f]{32}$")
        self.assertEqual(state["terminals"]["duat/t2"]["herdr.space"], out["space"][len("duat/"):])
        self.assertEqual(self.selected(state)[0], ["space.select", "--id", out["space"]])

    def test_a_local_tab_keeps_bare_ids(self):
        out, state = self.moved("tb1", "sp2")
        self.assertEqual(out["space"], "sp2")
        self.assertRegex(out["tab"], r"^tb[0-9a-f]{32}$")
        self.assertEqual(state["terminals"]["t1"], {"herdr.space": "sp2", "herdr.tab": out["tab"]})

    def test_a_failed_remote_move_is_put_back_with_bare_ids(self):
        r, state = move("duat/tb3", "duat/sp4", fail=["herdr-app do terminal.park --terminal duat/t2"])
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(state["terminals"]["duat/t1"]["herdr.space"], "sp3")
        self.assertRegex(state["terminals"]["duat/t1"]["herdr.tab"], r"^tb[0-9a-f]{32}$")
        self.assertEqual(state["terminals"]["duat/t2"], {"herdr.space": "sp3", "herdr.tab": "tb3"})

    def assert_back_together(self, state):
        t1, t2 = state["terminals"]["duat/t1"], state["terminals"]["duat/t2"]
        self.assertEqual(t1, t2)
        self.assertEqual(t1["herdr.space"], "sp3")
        self.assertRegex(t1["herdr.tab"], r"^tb[0-9a-f]{32}$")

    def test_a_move_that_fails_while_labelling_brings_every_terminal_back(self):
        r, state = move("duat/tb3", "duat/sp4", fail=["hc label duat/t2 herdr.space=sp4"])
        self.assertNotEqual(r.returncode, 0)
        self.assert_back_together(state)

    def test_a_park_that_finishes_late_is_waited_for(self):
        r, state = move("duat/tb3", "duat/sp4", fail=["herdr-app do terminal.park --terminal duat/t2"],
                        late={"duat/t1": 5})
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(state["terminals"]["duat/t2"], {"herdr.space": "sp3", "herdr.tab": "tb3"})
        self.assertEqual(state["terminals"]["duat/t1"]["herdr.space"], "sp3")
        self.assertRegex(state["terminals"]["duat/t1"]["herdr.tab"], r"^tb[0-9a-f]{32}$")

    def test_a_tab_never_changes_machine(self):
        for tab, dest in [("tb1", "duat/sp3"), ("duat/tb3", "sp1"), ("duat/tb3", "mark1/sp5")]:
            with self.subTest(tab=tab, dest=dest):
                r, state = move(tab, dest)
                self.assertNotEqual(r.returncode, 0)
                self.assertIn("a running terminal can't change machine", r.stderr)
                self.assertEqual(state["calls"], [["herdr-app", "ls"]])

if __name__ == "__main__":
    unittest.main()
