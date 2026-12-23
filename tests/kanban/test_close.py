"""The sessions of a card that enters Done close by themselves: which ones, when, and that nothing is erased.
herdr-core is a stand-in with terminals of its own, and Claude's folder is a temporary one.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import os
import subprocess
import sys
import unittest
from unittest import mock

from test_accept import STOP, Repo, git
from test_kanban import A, B, SCRIPT, Case, kanban

C = "33333333-3333-4333-8333-333333333333"
D = "44444444-4444-4444-8444-444444444444"


class Closes:
    """Terminals with Claude in them, and the detached process, run here with a clock of its own."""

    def setUp(self):
        super().setUp()
        self.terminals, self.killed, self.clock = {}, [], 0
        self.each_second = lambda: None
        for name, fake in (("hc", self.hc), ("hc_do", self.hc_do), ("adopt_children", lambda *a: None)):
            patch = mock.patch.object(kanban, name, fake)
            patch.start()
            self.addCleanup(patch.stop)

    @property
    def claude(self):
        return os.path.join(self.home, "claude")

    def env(self, **extra):
        return super().env(CLAUDE_CONFIG_DIR=self.claude, TMPDIR=os.path.join(self.home, "tmp"), **extra)

    def terminal(self, address, sid, state="idle", parent=None, outlives=False):
        """A terminal; without a `sid` something else than Claude runs in it."""
        pid = 1000 + len(self.terminals)
        self.terminals[address] = {
            "address": address, "state": "live", "parent": parent, "die_with_parent": bool(parent) and not outlives,
            "foreground": {"pid": pid}, "status": {"state": state} if state else None}
        if sid:
            os.makedirs(os.path.join(self.claude, "sessions"), exist_ok=True)
            with open(os.path.join(self.claude, "sessions", f"{pid}.json"), "w", encoding="utf-8") as f:
                json.dump({"pid": pid, "sessionId": sid}, f)

    def now_is(self, address, state):
        self.terminals[address]["status"] = {"state": state}

    def hc(self, command, terminal=None, *_, timeout=0):
        return {"terminals": list(self.terminals.values())} if command == "ls" else self.terminals.get(terminal, {})

    def hc_do(self, command, terminal, *_, timeout=0):
        self.assertEqual(command, "kill")
        self.killed.append(terminal)
        self.end(terminal)

    def end(self, terminal):
        self.terminals[terminal].update({"state": "finished", "foreground": None, "status": None})
        for t in list(self.terminals.values()):
            if t["parent"] == terminal and t["die_with_parent"] and t["state"] == "live":
                self.end(t["address"])

    def sleep(self, seconds):
        self.clock += seconds
        self.each_second()

    def close(self):
        """What the detached processes do; returns the terminals that were ended."""
        asked, self.closes[:] = list(self.closes), []
        with mock.patch.dict(os.environ, self.env(), clear=True), mock.patch.object(kanban.time, "sleep", self.sleep), \
             mock.patch.object(kanban.time, "monotonic", lambda: self.clock):
            for args in asked:
                kanban.run_close(*args)
        self.assertFalse(os.path.exists(os.path.join(self.boards, ".hook-error")))
        return self.killed

    def live(self):
        return [a for a, t in self.terminals.items() if t["state"] == "live"]

    def link(self, terminal, sid, *more, card_id=1, **how):
        self.terminal(terminal, sid, **how)
        self.board("link", card_id, "--terminal", terminal, "--session", sid, *more)


class EveryWay(Closes, Case):
    def setUp(self):
        super().setUp()
        self.board("add", "a", "--column", "review")
        self.link("t1", A, "--started")

    def test_accept(self):
        self.assertEqual(self.board("accept", 1)["column"], "done")
        self.assertEqual(self.close(), ["t1"])

    def test_a_drag_from_any_column(self):
        for column in ("ideas", "tasks", "executing", "stuck", "review"):
            with self.subTest(column):
                self.board("move", 1, column)
                self.terminal("t1", A)
                self.killed.clear()
                self.board("move", 1, "done")
                self.assertEqual(self.close(), ["t1"])

    def test_the_kanban_agent(self):
        self.board("move", 1, "tasks")
        self.board("agent", "--terminal", "t9", "--session", D)
        self.agent("board", "move", 1, "done", terminal="t9", session=D)
        self.assertEqual(self.close(), ["t1"])

    def test_only_entering_done_counts(self):
        self.board("move", 1, "done")
        self.closes.clear()
        self.board("add", "b", "--column", "done")
        self.board("edit", 1, "--title", "again")
        self.board("move", 1, "done", "--top")
        self.board("link", 1, "--terminal", "t1", "--session", A)
        self.assertEqual(self.closes, [])

    def test_a_card_without_sessions_starts_nothing(self):
        self.board("add", "b")
        self.board("move", 2, "done")
        self.assertEqual(self.closes, [])


class WhichOnes(Closes, Case):
    def setUp(self):
        super().setUp()
        self.board("add", "a", "--column", "tasks")

    def done(self):
        self.board("move", 1, "done")
        return self.close()

    def test_main_helper_planning_and_linked_by_hand(self):
        self.link("t1", A, "--started")  # planned it
        self.board("move", 1, "executing")
        self.link("t2", B)  # by hand
        self.link("t3", C, "--helper", state="done")
        self.assertEqual(sorted(self.done()), ["t1", "t2", "t3"])

    def test_one_that_works_or_waits_for_an_answer_stays_for_good(self):
        self.link("t1", A, state="working")
        self.link("t2", B, "--helper", state="blocked")
        self.link("t3", C, "--helper")
        self.each_second = lambda: self.now_is("t1", "idle")
        self.assertEqual(self.done(), ["t3"])
        self.assertEqual(self.clock, 0, "nothing to wait for")

    def test_one_that_another_unfinished_card_holds_stays_until_that_one_is_done(self):
        self.link("t1", A)
        self.board("add", "b", "--column", "executing")
        self.board("link", 2, "--terminal", "t1", "--session", A, "--take")
        self.assertEqual(self.done(), [])
        self.board("move", 2, "done")
        self.assertEqual(self.close(), ["t1"])

    def test_one_linked_to_another_card_by_its_terminal_only_stays(self):
        self.link("t1", A)
        self.board("move", 1, "done")
        self.board("add", "b", "--column", "executing")
        self.board("link", 2, "--terminal", "t1")
        self.assertEqual(self.close(), [])

    def test_the_kanban_agent_stays(self):
        self.link("t1", A)
        self.board("move", 1, "done")
        self.board("agent", "--terminal", "t1", "--session", A)
        self.assertEqual(self.close(), [])

    def test_one_that_the_user_took_off_the_card_stays(self):
        self.link("t1", A)
        self.link("t2", B, "--helper")
        self.board("unlink", 1, "--session", B)
        self.assertEqual(self.done(), ["t1"])

    def test_a_terminal_with_something_else_or_an_ended_claude_is_left_alone(self):
        self.link("t1", A)
        self.link("t2", B, "--helper")
        self.link("t3", C, "--helper")
        self.terminal("t1", D)  # another conversation
        self.terminal("t2", None, state=None)  # Claude ended, its shell is there
        del self.terminals["t3"]
        self.assertEqual(self.done(), [])

    def test_after_clear_the_new_conversation_is_the_cards_too(self):
        self.link("t1", A)
        self.run_kanban(["hook"], json.dumps({"session_id": B, "hook_event_name": "SessionStart", "source": "clear"}), HC_TERMINAL_ID="t1")
        self.terminal("t1", B)
        self.assertEqual(self.done(), ["t1"])

    def test_no_file_is_erased_and_the_card_keeps_its_sessions(self):
        self.link("t1", A, "--started")
        files = [os.path.join(self.claude, *p) for p in (
            ("projects", "-work", A + ".jsonl"), ("projects", "-work", A, "subagents", "a.jsonl"), ("file-history", A, "f"), ("session-env", A, "env"))]
        for path in files:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write("x")
        self.assertEqual(self.done(), ["t1"])
        self.assertEqual([p for p in files if not os.path.exists(p)], [])
        self.assertEqual((self.card()["session"]["id"], [s["id"] for s in self.card()["sessions"]]), (A, [A]))
        self.assertEqual(self.board("erase", 1, "--session", A)["erased"], [A], "Delete sessions works as before")

    def test_a_card_that_leaves_done_stops_it(self):
        self.link("t1", A)
        self.link("t2", B, "--helper")
        self.board("move", 1, "done")
        self.board("move", 1, "review")
        self.assertEqual(self.close(), [])
        self.board("move", 1, "done")
        asked = list(self.closes)
        kill = self.hc_do
        with mock.patch.object(kanban, "hc_do", lambda *a: (kill(*a), self.board("move", 1, "tasks"))):
            self.assertEqual(len(self.close()), 1, "it left between the two")
        self.board("move", 1, "done")
        self.closes[:] = asked
        self.assertEqual(len(self.close()), 1, "an older visit to Done closes nothing")

    def test_a_deleted_card_and_a_core_that_doesnt_answer_do_nothing(self):
        self.link("t1", A)
        self.board("move", 1, "done")
        with mock.patch.object(kanban, "hc", lambda *a, **k: {}):
            self.assertEqual(self.close(), [])
        self.board("move", 1, "tasks")
        self.board("move", 1, "done")
        self.board("rm", 1)
        self.assertEqual(self.close(), [])


class Children(Closes, Case):
    """What was started from a terminal ends with it."""

    def setUp(self):
        super().setUp()
        self.board("add", "a", "--column", "executing")
        self.link("t1", A, "--started")

    def done(self):
        self.board("move", 1, "done")
        return self.close()

    def test_the_outermost_first_so_that_no_parent_is_told(self):
        self.link("t2", B, "--helper", parent="t1")
        self.link("t3", C, "--helper", parent="t2", outlives=True)
        self.assertEqual(self.done(), ["t1", "t3"])
        self.assertEqual(self.live(), [])

    def test_a_helper_that_works_keeps_the_one_it_came_from(self):
        self.link("t2", B, "--helper", state="working", parent="t1")
        self.assertEqual(self.done(), [])

    def test_so_does_one_further_down_and_one_of_another_card(self):
        self.terminal("t2", None, state=None, parent="t1")
        self.board("add", "b", "--column", "executing")
        self.link("t3", B, card_id=2, parent="t2")
        self.assertEqual(self.done(), [])

    def test_one_that_outlives_it_or_is_no_agent_doesnt(self):
        self.terminal("t2", None, state=None, parent="t1")
        self.board("add", "b", "--column", "executing")
        self.link("t3", B, card_id=2, parent="t1", outlives=True)
        self.assertEqual(self.done(), ["t1"])
        self.assertEqual(self.live(), ["t3"])


class Merged(Closes, Repo):
    """The Stop hook of the session that merged moves the card, while that session still reports that it works."""

    def setUp(self):
        super().setUp()
        self.write_work()
        self.accept_unmerged()
        self.link("t3", C)  # two that worked on it before
        self.link("t2", B, parent="t1")
        self.link("t1", A, state="working")
        self.merge()
        git(self.project, "worktree", "remove", "--force", self.worktree)
        git(self.project, "branch", "-D", "feat")
        git(self.project, "push", "-q", "origin", "--delete", "feat")
        self.run_kanban(["hook"], json.dumps({"session_id": A, **STOP}), CLAUDECODE="1", HC_TERMINAL_ID="t1")
        self.assertEqual(self.card()["column"], "done")

    def test_it_closes_once_it_has_settled_and_its_child_not_before(self):
        self.each_second = lambda: self.clock == 3 and self.now_is("t1", "done")
        self.assertEqual(self.close(), ["t3", "t1"])
        self.assertEqual((self.live(), self.clock), ([], 3))

    def test_one_that_goes_on_working_stays_open(self):
        self.assertEqual(self.close(), ["t3", "t2"])
        self.assertEqual(self.live(), ["t1"])
        self.assertLess(self.clock, 65)

    def test_one_that_asks_something_stays_open(self):
        self.each_second = lambda: self.now_is("t1", "blocked")
        self.assertNotIn("t1", self.close())
        self.assertLess(self.clock, 5)

    def test_the_card_leaves_done_meanwhile(self):
        self.each_second = lambda: (self.now_is("t1", "idle"), self.board("move", 1, "tasks"))
        self.assertEqual(self.close(), ["t3"])


class Detached(Case):
    def test_the_process_ends_without_a_word_where_there_is_nothing_to_close(self):
        self.board("add", "a", "--column", "done")
        r = subprocess.run([sys.executable, "-I", SCRIPT, "close", "sp1", "1", "never"], env=self.env(), capture_output=True, text=True, timeout=20)
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "", ""))


del Repo  # it has no tests of its own

if __name__ == "__main__":
    unittest.main()
