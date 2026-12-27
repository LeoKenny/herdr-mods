"""offline.py's session records: a closed session keeps the space it ran in.

    python3 -m unittest discover -s tests
"""
import contextlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "..", "mods", "better-sidebar", "offline.py")

A = "11111111-1111-4111-8111-111111111111"
B = "22222222-2222-4222-8222-222222222222"


class Records(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = self.tmp.name
        self.env = dict(os.environ)
        os.environ["HOME"] = self.home
        os.environ["CLAUDE_OFFLINE_TMP"] = os.path.join(self.home, "tmp")
        spec = importlib.util.spec_from_file_location("offline", SCRIPT)
        self.off = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.off)
        # Terminals and their spaces, as `hc get` reports them.
        self.terms = {}
        self.off.hc_get = lambda term, timeout=10: self.terms.get(term)

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self.env)
        self.tmp.cleanup()

    def transcript(self, sid, cwd="/w"):
        d = os.path.join(self.home, ".claude", "projects", "-w")
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, sid + ".jsonl"), "w") as f:
            f.write(json.dumps({"type": "user", "cwd": cwd, "entrypoint": "cli", "message": {"content": "hello"}}) + "\n")

    def track(self, action, sid, term, space="sp1", source="startup"):
        self.terms[term] = {"labels": {"herdr.space": space}, "foreground": {"name": "zsh"}, "state": "live"}
        os.environ["HC_TERMINAL_ID"] = term
        sys.stdin = io.StringIO(json.dumps({"session_id": sid, "cwd": "/w", "source": source}))
        try:
            self.off.track(action)
        finally:
            sys.stdin = sys.__stdin__

    def listing(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.off.listing()
        return {s["id"]: s for s in json.loads(out.getvalue())["sessions"]}

    def records(self, kind):
        d = self.off.RECORDS if kind == "open" else self.off.CLOSED
        return sorted(p[:-5] for p in os.listdir(d)) if os.path.isdir(d) else []

    def test_a_clean_end_keeps_the_space(self):
        self.transcript(A)
        self.track("start", A, "t1", "sp9")
        self.assertEqual(self.records("open"), [A])
        self.track("end", A, "t1")
        self.assertEqual(self.records("open"), [])
        self.assertEqual(self.records("closed"), [A])
        s = self.listing()[A]
        self.assertEqual((s["kind"], s["space"]), ("closed", "sp9"))

    def test_a_record_left_open_is_interrupted_with_its_space(self):
        self.transcript(A)
        self.track("start", A, "t1", "sp9")
        self.terms["t1"]["foreground"] = {"name": "zsh"}
        s = self.listing()[A]
        self.assertEqual((s["kind"], s["space"]), ("interrupted", "sp9"))

    def test_a_new_session_in_the_same_terminal_closes_the_old_record(self):
        self.transcript(A)
        self.transcript(B)
        self.track("start", A, "t1", "sp9")
        self.track("start", B, "t1", "sp9")
        self.assertEqual(self.records("open"), [B])
        self.assertEqual(self.records("closed"), [A])

    def test_resuming_drops_the_closed_record(self):
        self.transcript(A)
        self.track("start", A, "t1", "sp1")
        self.track("end", A, "t1")
        self.track("start", A, "t2", "sp2")
        self.assertEqual(self.records("closed"), [])
        self.assertEqual(self.records("open"), [A])

    def test_a_closed_record_lasts_as_long_as_its_transcript(self):
        self.transcript(A)
        self.track("start", A, "t1")
        self.track("end", A, "t1")
        for p in os.listdir(os.path.join(self.home, ".claude", "projects", "-w")):
            os.remove(os.path.join(self.home, ".claude", "projects", "-w", p))
        self.listing()
        self.assertEqual(self.records("closed"), [])

    def test_delete_removes_the_closed_record(self):
        self.transcript(A)
        self.track("start", A, "t1")
        self.track("end", A, "t1")
        with contextlib.redirect_stdout(io.StringIO()):
            self.off.delete(A)
        self.assertEqual(self.records("closed"), [])

    def test_delete_leaves_the_other_sessions_files_and_prompts(self):
        self.transcript(A)
        self.transcript(B)
        claude = os.path.join(self.home, ".claude")
        for sid in (A, B):
            os.makedirs(os.path.join(claude, "file-history", sid))
            os.makedirs(os.path.join(claude, "projects", "-w", sid))
        history = os.path.join(claude, "history.jsonl")
        line = lambda sid, text: json.dumps({"display": text, "sessionId": sid}, separators=(",", ":")) + "\n"
        # B's second prompt names A's id, and one line isn't JSON: neither is A's.
        others = [line(B, "one"), line(B, f"look at {A}"), "not json\n"]
        with open(history, "w") as f:
            f.write(others[0] + line(A, "mine") + others[1] + line(A, "mine too") + others[2])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.off.delete(A)
        self.assertEqual(json.loads(out.getvalue())["history_lines"], 2)
        with open(history) as f:
            self.assertEqual(f.read(), "".join(others))
        self.assertEqual(sorted(os.listdir(os.path.join(claude, "projects", "-w"))), [B, B + ".jsonl"])
        self.assertEqual(os.listdir(os.path.join(claude, "file-history")), [B])

    def test_close_keeps_the_session_as_closed_in_its_space(self):
        self.transcript(A)
        self.track("start", A, "t1", "sp9")
        self.off.stop = lambda term: A
        with contextlib.redirect_stdout(io.StringIO()):
            self.off.close("t1")
        self.assertEqual(self.records("open"), [])
        self.assertEqual(self.records("closed"), [A])
        s = self.listing()[A]
        self.assertEqual((s["kind"], s["space"]), ("closed", "sp9"))

    def test_a_session_closed_before_records_has_no_space(self):
        self.transcript(A)
        self.assertEqual(self.listing()[A]["space"], "")

    def test_outside_herdr_nothing_is_written(self):
        os.environ.pop("HC_TERMINAL_ID", None)
        sys.stdin = io.StringIO(json.dumps({"session_id": A}))
        try:
            self.off.track("start")
        finally:
            sys.stdin = sys.__stdin__
        self.assertEqual(self.records("open"), [])

    def test_a_record_without_a_transcript_is_not_listed_and_is_dropped(self):
        # A session cut off before any prompt has no transcript: nothing to resume.
        self.track("start", A, "t1", "sp9")
        self.terms["t1"]["foreground"] = {"name": "zsh"}
        self.assertNotIn(A, self.listing())
        self.assertEqual(self.records("open"), [])

    def point_record_at_home(self, sid, term):
        path = os.path.join(self.off.RECORDS, sid + ".json")
        with open(path) as f:
            r = json.load(f)
        r["cwd"] = self.home
        with open(path, "w") as f:
            json.dump(r, f)
        self.terms[term].update(foreground={"name": "zsh"}, state="live", cwd=self.home)

    def test_restore_never_types_a_resume_for_a_missing_transcript(self):
        self.track("start", A, "t1", "sp9")
        self.point_record_at_home(A, "t1")
        sent = []
        self.off.hc_send = lambda term, text: (sent.append(text), (True, ""))[1]
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.off.restore()
        self.assertEqual(sent, [])
        self.assertEqual(json.loads(out.getvalue())["dropped"], [{"terminal": "t1", "session": A}])
        self.assertEqual(self.records("open"), [])

    def test_restore_still_resumes_a_session_with_a_transcript(self):
        self.transcript(A)
        self.track("start", A, "t1", "sp9")
        self.point_record_at_home(A, "t1")
        sent = []
        self.off.hc_send = lambda term, text: (sent.append(text), (True, ""))[1]
        with contextlib.redirect_stdout(io.StringIO()):
            self.off.restore()
        self.assertEqual(len(sent), 1)
        self.assertIn(f"claude --resume {A}", sent[0])
        self.assertEqual(self.records("open"), [])
        # Until its own SessionStart (or if that never comes) it is closed in its space.
        s = self.listing()[A]
        self.assertEqual((s["kind"], s["space"]), ("closed", "sp9"))

    def test_restore_leaves_a_session_that_is_running(self):
        # Suspended with Ctrl-Z: its terminal's foreground is a shell.
        self.transcript(A)
        self.track("start", A, "t1", "sp9")
        self.point_record_at_home(A, "t1")
        self.off.running_ids = lambda: {A}
        sent = []
        self.off.hc_send = lambda term, text: (sent.append(text), (True, ""))[1]
        with contextlib.redirect_stdout(io.StringIO()):
            self.off.restore()
        self.assertEqual(sent, [])
        self.assertEqual(self.records("open"), [A])

    def test_two_restores_at_once_type_one_command(self):
        self.transcript(A)
        self.track("start", A, "t1", "sp9")
        self.point_record_at_home(A, "t1")
        sent = []

        def send(term, text):
            sent.append(text)
            self.off.restore()  # another one, while this one still sends
            return True, ""

        self.off.hc_send = send
        with contextlib.redirect_stdout(io.StringIO()):
            self.off.restore()
        self.assertEqual(len(sent), 1)

    def test_a_claude_started_inside_a_session_leaves_its_record_alone(self):
        self.transcript(A)
        self.track("start", A, "t1", "sp9")
        self.off.running_ids = lambda: {A}
        self.track("start", B, "t1", "sp9")
        self.track("end", B, "t1")
        self.assertEqual(self.records("open"), [A])
        self.assertEqual(self.records("closed"), [])

    def test_clear_moves_the_terminal_to_the_new_session(self):
        # Same Claude, new id: the old one may still read as running for a moment.
        self.transcript(A)
        self.track("start", A, "t1", "sp9")
        self.off.running_ids = lambda: {A}
        self.track("start", B, "t1", "sp9", source="clear")
        self.assertEqual(self.records("open"), [B])
        self.assertEqual(self.records("closed"), [A])

    def test_a_running_sessions_earlier_claude_ai_ids_still_count(self):
        self.transcript(A)
        path = os.path.join(self.home, ".claude", "projects", "-w", A + ".jsonl")
        with open(path, "a") as f:
            f.write(json.dumps({"type": "bridge-session", "bridgeSessionId": "cse_X1"}) + "\n")

        def bridges():
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.off.listing()
            return json.loads(out.getvalue())["bridges"]

        self.assertEqual(bridges(), ["X1"])
        self.off.running_ids = lambda: {A}
        self.assertEqual(bridges(), ["X1"])
        self.assertEqual(bridges(), ["X1"])

    def test_refresh_prints_only_the_list(self):
        r = subprocess.run([sys.executable, "-I", SCRIPT, "refresh"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)["sessions"], [])
        self.assertIn("restored", r.stderr)


if __name__ == "__main__":
    unittest.main()
