"""Every session of a card, and erasing the chosen ones. Uses a temporary Claude folder and a
temporary temporary folder, never the real ones.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import os
import subprocess
import sys
import unittest

from test_kanban import A, B, Case

C = "33333333-3333-4333-8333-333333333333"


class Sessions(Case):
    def setUp(self):
        super().setUp()
        self.claude = os.path.join(self.home, "claude")
        self.temporary = os.path.join(self.home, "tmp")
        self.uid_tmp = os.path.join(self.temporary, f"claude-{os.getuid()}")

    def env(self, **extra):
        return super().env(CLAUDE_CONFIG_DIR=self.claude, TMPDIR=self.temporary, **extra)

    def hook(self, event, terminal="t1"):
        r = self.run_kanban(["hook"], json.dumps(event), HC_TERMINAL_ID=terminal)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def sessions(self, card_id=1):
        return self.board("sessions", card_id)

    def make_conversation(self, sid, project="-work"):
        """What Claude leaves for one conversation, plus the memory and history that must stay."""
        paths = {
            "file": os.path.join(self.claude, "projects", project, f"{sid}.jsonl"),
            "subagents": os.path.join(self.claude, "projects", project, sid, "subagents", "a.jsonl"),
            "history_of_files": os.path.join(self.claude, "file-history", sid, "f"),
            "env": os.path.join(self.claude, "session-env", sid, "env"),
            "temporary": os.path.join(self.uid_tmp, project, sid, "started"),
        }
        for p in paths.values():
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "w", encoding="utf-8") as f:
                f.write("x")
        return paths

    def keep_others(self, sid):
        """Files that belong to no session of the card: they must not be touched."""
        keep = {
            "memory": os.path.join(self.claude, "projects", "-work", "memory", "MEMORY.md"),
            "history": os.path.join(self.claude, "history.jsonl"),
            "other": os.path.join(self.claude, "projects", "-work", C + ".jsonl"),
        }
        for p in keep.values():
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "w", encoding="utf-8") as f:
                f.write("keep")
        return keep

    def running(self, sid, pid=None):
        """A Claude session file, as Claude writes it while it runs."""
        folder = os.path.join(self.claude, "sessions")
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, f"{pid or os.getpid()}.json"), "w", encoding="utf-8") as f:
            json.dump({"pid": pid or os.getpid(), "sessionId": sid}, f)

    # --- keeping them ---------------------------------------------------------------------------

    def test_a_new_session_keeps_the_planning_one(self):
        self.board("add", "Kanban mod", "--column", "tasks")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        self.board("move", 1, "executing")
        self.board("link", 1, "--session", B, "--terminal", "t2", "--started")
        rows = self.sessions()
        self.assertEqual([(r["id"], r["role"], r["started"], r["current"]) for r in rows],
                         [(A, "plan", False, False), (B, "work", True, True)])
        self.assertEqual(self.card()["session"]["id"], B)

    def test_a_session_linked_by_hand_is_not_started_by_the_board(self):
        self.board("add", "Kanban mod", "--column", "executing")
        self.board("link", 1, "--terminal", "t1")
        self.agent("show", terminal="t1", session=A)  # the session answers its card for the first time
        rows = self.sessions()
        self.assertEqual([(r["id"], r["started"], r["role"]) for r in rows], [(A, False, "work")])

    def test_after_clear_the_old_conversation_is_still_listed(self):
        self.board("add", "Kanban mod", "--column", "executing")
        self.board("link", 1, "--session", A, "--terminal", "t1", "--started")
        self.hook({"session_id": B, "hook_event_name": "SessionStart", "source": "clear"}, terminal="t1")
        self.assertEqual([r["id"] for r in self.sessions()], [A, B])
        self.assertEqual([r["current"] for r in self.sessions()], [False, True])

    def test_unlinking_keeps_the_session(self):
        self.board("add", "Kanban mod", "--column", "executing")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        self.board("unlink", 1)
        self.assertIsNone(self.card()["session"])
        self.assertEqual([r["id"] for r in self.sessions()], [A])
        self.assertFalse(self.sessions()[0]["current"])

    def test_a_card_from_an_old_board_lists_its_one_session(self):
        os.makedirs(self.boards, exist_ok=True)
        old = {"version": 1, "space": {"id": "sp1", "name": "", "folder": ""}, "next": 2, "cards": [{
            "id": 1, "title": "old", "description": "", "column": "done", "checklist": [], "project": None,
            "stuck": None, "result": None, "feedback": None, "createdBy": "you", "fromCard": None,
            "created": "2026-01-01T00:00:00.000Z", "moved": "2026-01-01T00:00:00.000Z", "history": [],
            "session": {"terminal": "t1", "id": A, "cwd": None, "setup": None, "worktree": None, "linked": None}}]}
        with open(os.path.join(self.boards, "sp1.json"), "w", encoding="utf-8") as f:
            json.dump(old, f)
        self.assertEqual([(r["id"], r["current"]) for r in self.sessions()], [(A, True)])

    def test_a_card_without_sessions_lists_none(self):
        self.board("add", "a")
        self.assertEqual(self.sessions(), [])
        self.assertIn("no sessions", self.run_kanban(["board", "--space", "sp1", "sessions", "1"]).stdout)

    def test_a_session_taken_by_another_unfinished_card_is_held(self):
        self.board("add", "a", "--column", "executing")
        self.board("add", "b", "--column", "executing")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        self.board("link", 2, "--session", A, "--terminal", "t1", "--take")
        self.assertIsNone(self.card(1)["session"])
        self.assertEqual([(r["id"], r["holder"]) for r in self.sessions(1)], [(A, 2)])
        self.make_conversation(A)
        self.assertEqual(self.board("erase", 1, "--session", A)["failed"][0]["reason"],
                         "it is linked to card #2, which isn't finished")

    # --- erasing them ---------------------------------------------------------------------------

    def test_erasing_removes_only_what_claude_keeps_of_the_session(self):
        self.board("add", "a", "--column", "done")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        paths = self.make_conversation(A)
        keep = self.keep_others(A)
        result = self.board("erase", 1, "--session", A)
        self.assertEqual(result["erased"], [A])
        self.assertEqual(result["failed"], [])
        for p in paths.values():
            self.assertFalse(os.path.exists(p), p)
        for p in keep.values():
            self.assertTrue(os.path.exists(p), p)
        self.assertEqual(self.sessions(), [])
        self.assertIsNone(self.card()["session"])

    def test_a_running_session_is_not_erased(self):
        self.board("add", "a", "--column", "done")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        paths = self.make_conversation(A)
        self.running(A)
        result = self.board("erase", 1, "--session", A)
        self.assertEqual(result["erased"], [])
        self.assertIn("still running", result["failed"][0]["reason"])
        self.assertTrue(os.path.exists(paths["file"]))
        self.assertEqual(self.sessions()[0]["running"], True)

    def test_a_session_file_of_an_ended_claude_does_not_block(self):
        self.board("add", "a", "--column", "done")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        self.make_conversation(A)
        child = subprocess.Popen([sys.executable, "-c", "pass"])
        child.wait()  # its pid is free now
        self.running(A, pid=child.pid)
        self.assertEqual(self.board("erase", 1, "--session", A)["erased"], [A])

    def test_a_session_of_another_unfinished_card_is_not_erased(self):
        self.board("add", "a", "--column", "done")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        self.board("add", "b", "--column", "executing")
        self.board("link", 2, "--session", A, "--terminal", "t2", "--take")
        paths = self.make_conversation(A)
        result = self.board("erase", 1, "--session", A)
        self.assertEqual(result["erased"], [])
        self.assertIn("card #2", result["failed"][0]["reason"])
        self.assertTrue(os.path.exists(paths["file"]))

    def test_erasing_takes_the_session_off_a_finished_card_too(self):
        self.board("add", "a", "--column", "done")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        self.board("add", "b", "--column", "done")
        self.board("link", 2, "--session", A, "--terminal", "t2", "--take")
        self.make_conversation(A)
        self.assertEqual(self.board("erase", 1, "--session", A)["erased"], [A])
        self.assertIsNone(self.card(2)["session"])
        self.assertEqual(self.sessions(2), [])

    def test_a_session_that_is_not_on_the_card_is_refused(self):
        self.board("add", "a", "--column", "done")
        self.make_conversation(B)
        result = self.board("erase", 1, "--session", B)
        self.assertEqual(result["failed"], [{"session": B, "reason": "it is not a session of this card"}])
        self.assertTrue(os.path.exists(os.path.join(self.claude, "projects", "-work", B, "subagents", "a.jsonl")))

    def test_the_others_are_erased_when_one_fails(self):
        self.board("add", "a", "--column", "done")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        self.board("link", 1, "--session", B, "--terminal", "t1")
        self.make_conversation(A)
        self.make_conversation(B)
        self.running(A)
        result = self.board("erase", 1, "--session", A, "--session", B)
        self.assertEqual(result["erased"], [B])
        self.assertEqual([f["session"] for f in result["failed"]], [A])
        self.assertEqual([r["id"] for r in self.sessions()], [A])
        self.assertTrue(os.path.exists(os.path.join(self.claude, "projects", "-work", A + ".jsonl")))

    def test_a_session_with_no_id_yet_is_erased_by_its_terminal(self):
        self.board("add", "a", "--column", "done")
        self.board("link", 1, "--terminal", "t7")
        self.assertEqual(self.board("erase", 1, "--session", "t7")["erased"], ["t7"])
        self.assertEqual(self.sessions(), [])

    def test_a_temporary_folder_of_another_session_is_left_alone(self):
        self.board("add", "a", "--column", "done")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        other = self.make_conversation(B)
        self.board("erase", 1, "--session", A)
        self.assertTrue(os.path.exists(other["temporary"]))

    def test_agents_can_not_erase_or_list_sessions(self):
        self.board("add", "a", "--column", "done")
        r = self.run_kanban(["board", "--space", "sp1", "erase", "1", "--session", A], CLAUDECODE="1")
        self.assertEqual(r.returncode, 1)
        self.assertIn("is the user's", r.stderr + r.stdout)
        r = self.run_kanban(["board", "--space", "sp1", "sessions", "1"], CLAUDECODE="1")
        self.assertEqual(r.returncode, 1)

    def test_the_text_of_the_list_and_of_an_erase(self):
        self.board("add", "a", "--column", "done")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        r = self.run_kanban(["board", "--space", "sp1", "sessions", "1"])
        self.assertIn(f"{A}  work, linked by hand, ended, current", r.stdout)
        r = self.run_kanban(["board", "--space", "sp1", "erase", "1", "--session", A])
        self.assertEqual(r.stdout.strip(), f"Erased 1 session(s) of card #1.")


if __name__ == "__main__":
    unittest.main()
