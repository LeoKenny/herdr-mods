"""The Kanban agent: who it is, what it may do, and what it asks of Herdr, which is a function here.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import os
import unittest
from unittest import mock

from test_helpers import C, Helpers
from test_kanban import A, B, kanban


class Agent(Helpers):
    """The Kanban agent is session A in t1; another session is B in t2."""

    def setUp(self):
        super().setUp()
        self.requests, self.answer = [], {"text": "ok"}
        self.herdr_open = True
        clock = mock.patch.object(kanban.time, "sleep", self.herdr)
        clock.start()
        self.addCleanup(clock.stop)
        self.terminal("t1", A)
        self.terminal("t2", B)

    def herdr(self, _seconds):
        """Runs whenever the command waits: Herdr takes the request and answers it."""
        if not self.herdr_open:
            return
        found = kanban.next_request(kanban.Store(kanban.boards_folder()), ["sp1"], 0)["request"]
        if found:
            self.requests.append((found["action"], found["card"], {k: v for k, v in found["options"].items() if v}))
            answer = self.answer(found) if callable(self.answer) else self.answer
            kanban.answer_request(found["id"], json.dumps(answer))

    def set_agent(self, *cards):
        for title, column in cards:
            self.board("add", title, "--column", column)
        return self.board("agent", "--terminal", "t1", "--session", A)

    def b(self, *args, **kw):
        """`kanban board` by the Kanban agent."""
        return self.agent("board", *args, **kw)

    def no(self, *args, **kw):
        return self.b(*args, ok=False, **kw)

    def requests_left(self):
        folder = os.path.join(os.path.dirname(self.boards), "requests")
        return os.listdir(folder) if os.path.isdir(folder) else []


class Record(Agent):
    def test_set_show_and_clear(self):
        self.assertIsNone(self.board("agent"))
        agent = self.board("agent", "--terminal", "t1", "--cwd", "/w", "--setup", "Opus")
        self.assertEqual((agent["terminal"], agent["id"], agent["cwd"], agent["setup"]), ("t1", A, "/w", "Opus"),
                         "its conversation is looked up")
        self.assertEqual(self.board("agent")["id"], A)
        self.assertIsNone(self.board("agent", "--clear"))
        self.assertIn("is the user's", self.no("ls"))

    def test_saved_says_whether_it_can_be_resumed(self):
        self.set_agent()
        self.assertFalse(self.board("agent")["saved"], "nothing was said yet")
        folder = os.path.join(self.claude, "projects", "-w")
        os.makedirs(os.path.join(folder, A), exist_ok=True)
        self.assertFalse(self.board("agent")["saved"], "its folder is not the conversation")
        open(os.path.join(folder, A + ".jsonl"), "w").close()
        self.assertTrue(self.board("agent")["saved"])
        self.assertNotIn("saved", self.board("ls")["agent"], "it isn't kept in the board")
        self.board("agent", "--terminal", "t5")
        self.assertFalse(self.board("agent")["saved"], "no conversation is known")

    def test_one_per_space_and_a_session_is_the_agent_of_one(self):
        self.set_agent()
        self.board("agent", "--terminal", "t2", "--session", B)
        self.no("ls")
        self.b("ls", terminal="t2", session=B)
        self.board("agent", "--session", B, space="sp2")
        self.assertIsNone(self.board("agent"))

    def test_a_session_with_a_card_is_not_it_and_it_gets_no_card(self):
        self.main()
        self.assertEqual(self.board("agent", "--session", A, ok=False)["error"]["code"], "linked")
        self.board("agent", "--session", B, "--terminal", "t2")
        for link in (["--session", B], ["--terminal", "t2"], ["--terminal", "t2", "--helper"], ["--session", B, "--take"]):
            self.assertEqual(self.board("link", 1, *link, ok=False)["error"]["code"], "linked")

    def test_another_claude_in_its_terminal_later_can_have_a_card(self):
        self.set_agent(("a", "tasks"))
        self.terminal("t1", C)
        self.board("link", 1, "--terminal", "t1", "--helper")
        self.assertEqual(self.helpers(), [C])

    def test_after_clear_the_new_conversation_is_it(self):
        self.set_agent()
        self.start_event("t1", C, "clear")
        self.b("ls", session=C)
        self.no("ls", session=A)

    def test_resumed_in_another_terminal_it_is_it(self):
        self.set_agent()
        self.start_event("t7", A, "resume")
        self.assertEqual(self.board("agent")["terminal"], "t7")
        self.b("ls", terminal="t7")
        self.start_event("t7", C, "clear")
        self.b("ls", terminal="t7", session=C)

    def test_set_before_it_has_a_conversation(self):
        self.board("agent", "--terminal", "t5")
        self.b("ls", terminal="t5", session=C)
        self.assertEqual(self.board("agent")["id"], C)

    def test_other_sessions_in_its_terminal_are_not_it(self):
        self.set_agent()
        self.start_event("t1", C, "startup")  # `claude -p` run by it
        self.no("ls", session=C)
        self.assertEqual(self.board("agent")["id"], A)

    def test_a_session_it_starts_is_not_it(self):
        self.board("add", "a", "--column", "executing")
        self.set_agent()
        self.starts("t3", C, "t1")
        self.assertEqual(self.helpers(), [])
        self.assertIn("is the user's", self.no("ls", terminal="t3", session=C))
        self.assertIn("has no card", self.agent(terminal="t3", session=C, ok=False))
        self.board("link", 1, "--session", C, "--terminal", "t3")
        self.assertIn("Card #1", self.agent(terminal="t3", session=C))
        self.assertIn("is the user's", self.no("show", 1, terminal="t3", session=C))

    def test_it_is_not_linked_to_the_card_its_terminal_comes_from(self):
        self.main()
        self.terminal("t4", C, "t1")
        self.board("agent", "--session", C, "--terminal", "t4")
        self.start_event("t4", C, "resume")
        self.assertEqual(self.helpers(), [])

    def start_event(self, at, session, source):
        r = self.run_kanban(["hook"], json.dumps({"session_id": session, "hook_event_name": "SessionStart", "source": source}),
                            CLAUDECODE="1", HC_TERMINAL_ID=at)
        self.assertEqual((r.returncode, r.stdout + r.stderr), (0, ""))
        self.assertFalse(os.path.exists(os.path.join(self.boards, ".hook-error")))


class WholeBoard(Agent):
    def test_kanban_shows_the_board_and_what_it_can_do(self):
        self.set_agent(("Fix login", "tasks"))
        text = self.agent()
        self.assertIn("#1 Fix login", text)
        self.assertIn("kanban board start N", text)
        for rule in ("Act only when the user asks", "AskUserQuestion", "- Organize", "- Review", "- Plan or do a card"):
            self.assertIn(rule, text)
        self.assertEqual(json.loads(self.agent("--json"))["cards"][0]["id"], 1)
        self.assertIn("no card of your own", self.agent("step", "add", "x", ok=False))

    def test_only_its_own_board(self):
        self.board("add", "secret", space="sp2")
        self.set_agent(("a", "tasks"))
        self.assertIn("this space's board only", self.no("--space", "sp2", "ls"))
        self.b("--space", "sp1", "ls")
        self.no("waiting")

    def test_what_is_for_the_user_and_for_herdr(self):
        self.set_agent(("a", "tasks"))
        for command in (["agent", "--clear"], ["link", 1, "--terminal", "t1"], ["erase", 1, "--session", A], ["serve", "sp1"],
                        ["answer", "x", "--data", "{}"]):
            self.assertIn("isn't for the Kanban agent", self.no(*command))
        self.assertEqual(self.board("agent")["id"], A)

    def test_add_edit_reorder_move_and_steps(self):
        self.set_agent(("a", "tasks"))
        self.b("add", "b", "--column", "tasks", "--desc", "why")
        self.b("move", 2, "tasks", "--before", 1)
        self.assertEqual(self.order("tasks"), [2, 1])
        self.b("edit", 2, "--append", "more")
        self.b("step", 2, "add", "one", "two")
        self.b("step", 2, "done", 1)
        self.b("move", 2, "ideas")
        card = self.card(2)
        self.assertEqual((card["column"], card["description"], len(card["checklist"]), card["createdBy"]), ("ideas", "why\n\nmore", 2, "agent"))
        self.assertEqual(card["history"][-1]["by"], "agent")
        self.assertIn("ideas or tasks", self.no("add", "c", "--column", "executing"))
        self.assertEqual(self.requests, [])

    def test_sending_back_a_card_in_review(self):
        self.set_agent(("a", "tasks"), ("b", "review"))
        self.b("move", 2, "tasks", "--note", "no tests")
        self.assertEqual((self.order("tasks"), self.card(2)["feedback"]), ([2, 1], "no tests"))

    def test_moving_to_executing_names_the_two_ways(self):
        self.set_agent(("a", "tasks"))
        self.assertIn("kanban board start 1", self.no("move", 1, "executing"))
        self.assertEqual(self.card()["column"], "tasks")
        self.b("move", 1, "executing", "--no-start")
        self.assertEqual(self.card()["column"], "executing")

    def test_an_idea_goes_to_its_board(self):
        self.set_agent()
        self.agent("idea", "Later", "--project", self.home)
        self.assertEqual(self.card(1)["title"], "Later")


class AsksHerdr(Agent):
    def test_plan_start_and_resume(self):
        self.set_agent(("a", "tasks"))
        self.assertIn("ok", self.b("plan", 1))
        self.b("start", 1, "--new", "--worktree", "--note", "x")
        self.b("start", 1, "--own", "--same-folder")
        self.b("resume", 1)
        self.assertEqual(self.requests, [("plan", 1, {}), ("start", 1, {"fresh": True, "worktree": True, "note": "x"}),
                                         ("start", 1, {"own": True, "same": True}), ("resume", 1, {})])
        self.assertEqual(self.requests_left(), [])
        answer = json.loads(self.b("start", 1, "--json"))
        self.assertEqual((answer["text"], answer["card"]["id"]), ("ok", 1))

    def test_a_card_that_is_not_there_is_not_asked_for(self):
        self.set_agent()
        for action in ("plan", "start", "resume", "accept", "rm"):
            self.assertIn("no card #4", self.no(action, 4))
        self.assertEqual(self.requests, [])

    def test_a_refusal_of_herdr_reaches_the_agent(self):
        self.set_agent(("a", "tasks"))
        self.answer = {"error": {"code": "choose", "message": "Choose: --worktree or --same-folder"}}
        self.assertIn("--worktree or --same-folder", self.no("start", 1))
        r = self.run_kanban(["board", "start", "1", "--json"], CLAUDECODE="1", HC_TERMINAL_ID="t1", CLAUDE_CODE_SESSION_ID=A)
        self.assertEqual(json.loads(r.stdout)["error"]["code"], "choose")

    def test_without_herdr_nothing_happens(self):
        self.set_agent(("a", "tasks"), ("b", "review"), ("c", "done"))
        self.board("link", 3, "--session", C, "--started")
        self.herdr_open = False
        before = self.board("ls")
        with mock.patch.object(kanban, "TAKEN_IN", 0.01):
            for command in (["plan", 1], ["start", 1], ["resume", 1], ["accept", 2], ["move", 2, "done"], ["rm", 3]):
                self.assertIn("Herdr isn't open", self.no(*command))
        self.assertEqual(self.board("ls"), before)
        self.assertEqual(self.requests_left(), [], "nothing is left to be carried out later")

    def test_herdr_that_takes_too_long(self):
        self.set_agent(("a", "tasks"))
        with mock.patch.object(kanban, "answer_request", lambda *a: None), mock.patch.object(kanban, "ANSWERED_IN", 0.01):
            self.assertIn("still busy", self.no("start", 1))

    def test_accept_is_herdrs_also_by_a_move_to_done(self):
        self.set_agent(("a", "review"), ("b", "tasks"))
        self.b("accept", 1)
        self.b("accept", 1, "--just")
        self.b("move", 1, "done")
        self.assertEqual(self.requests, [("accept", 1, {}), ("accept", 1, {"mode": "just"}), ("accept", 1, {})])
        self.assertIn("works from Review", self.no("accept", 2))

    def test_delete_is_herdrs_only_when_sessions_go_too(self):
        self.set_agent(("a", "tasks"), ("b", "done"), ("c", "done"))
        self.board("link", 1, "--session", B)
        self.board("link", 3, "--session", C, "--started")
        self.b("rm", 1)
        self.b("rm", 2)
        self.assertEqual(self.requests, [])
        self.answer = lambda r: (self.board("rm", r["card"]), {"text": "gone"})[1]
        self.assertIn("gone", self.b("rm", 3))
        self.assertEqual((self.requests, self.board("ls")["cards"]), ([("rm", 3, {})], []))

    def test_who_asked_is_in_the_history(self):
        self.set_agent(("a", "tasks"), ("b", "review"))
        self.board("move", 1, "executing", "--by=agent")
        self.board("accept", 2, "--by=agent")
        self.assertEqual([self.card(n)["history"][-1]["by"] for n in (1, 2)], ["agent", "agent"])

    def test_its_own_conversation_is_never_erased(self):
        self.board("add", "old", "--column", "done")
        self.board("link", 1, "--session", A, "--started")
        self.set_agent()
        self.assertTrue(self.board("sessions", 1)[0]["agent"])
        self.assertIn("Kanban agent", self.board("erase", 1, "--session", A)["failed"][0]["reason"])


class Serving(Agent):
    def setUp(self):
        super().setUp()
        self.folder = os.path.join(os.path.dirname(self.boards), "requests")
        os.makedirs(self.folder)
        self.herdr_open = False

    def leave(self, name, space="sp1", age=0):
        path = os.path.join(self.folder, name)
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"id": name.split(".")[0], "space": space, "card": 1, "action": "start", "options": {}}, f)
        at = os.path.getmtime(path) - age
        os.utime(path, (at, at))

    def test_the_oldest_first_once_and_only_for_the_spaces_asked_for(self):
        self.leave("b.new", age=1)
        self.leave("a.new", age=5)
        self.leave("c.new", "sp9", age=9)
        found = [self.board("serve", "sp1", "sp2")["request"] for _ in range(3)]
        self.assertEqual([f and f["id"] for f in found], ["a", "b", None])

    def test_a_board_that_cant_be_read_stops_no_request(self):
        os.makedirs(self.boards, exist_ok=True)
        with open(os.path.join(self.boards, "sp2.json"), "w") as f:
            f.write("{")
        self.board("serve", "sp1", "sp2")

    def test_what_nobody_waits_for_any_more_is_removed(self):
        self.leave("a.new", age=60)
        self.leave("b.taken", age=60)
        self.leave("c.done", age=4000)
        self.assertIsNone(self.board("serve", "sp1")["request"])
        self.assertEqual(os.listdir(self.folder), ["b.taken"])

    def test_it_waits_only_where_there_is_a_kanban_agent(self):
        slept = []
        with mock.patch.object(kanban.time, "sleep", slept.append):
            self.assertEqual(self.board("serve", "--wait", "5", "sp1"), {"request": None, "agent": False})
            self.assertEqual(slept, [])
            self.set_agent()
            with mock.patch.object(kanban.time, "sleep", lambda _s: self.leave("a.new")):
                self.assertEqual(self.board("serve", "--wait", "5", "sp1")["request"]["id"], "a")

    def test_an_answer_is_for_a_request(self):
        self.assertEqual(self.board("answer", "../x", "--data", "{}", ok=False)["error"]["code"], "no-request")


if __name__ == "__main__":
    unittest.main()
