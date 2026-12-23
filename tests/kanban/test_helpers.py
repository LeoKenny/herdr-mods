"""A card with several sessions: the main one, helpers, and the children that are linked by themselves.
herdr-core is a table of terminals here, and time is what the test says.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import os
import unittest
from unittest import mock

from test_kanban import A, B, ERROR, PERMISSION, PROMPT, TOOL, Case, ask, kanban, stop

C = "33333333-3333-4333-8333-333333333333"
D = "44444444-4444-4444-8444-444444444444"
LATER = "2020-01-01T00:00:00.000Z"  # linked long ago: a helper that just started counts as working


class Helpers(Case):
    def setUp(self):
        super().setUp()
        self.claude = os.path.join(self.home, "claude")
        os.makedirs(os.path.join(self.claude, "sessions"))
        self.terminals, self.watches, self.asked = {}, [], []
        for name, fake in (("hc", self.hc), ("start_watch", lambda *a: self.watches.append(a))):
            patch = mock.patch.object(kanban, name, fake)
            patch.start()
            self.addCleanup(patch.stop)

    def env(self, **extra):
        return super().env(CLAUDE_CONFIG_DIR=self.claude, **extra)

    def hc(self, command, terminal=None, *_, timeout=0):
        self.asked.append((command, terminal))
        if command == "ls":
            return {"terminals": [{"address": t["address"], "parent": t["parent"], "state": t["state"]}
                                  for t in self.terminals.values()]}
        return self.terminals.get(terminal, {})

    def terminal(self, at, session=None, parent=None, status="idle", title=None, live=True):
        """A terminal of herdr-core; with a session, Claude runs in it."""
        self.pid = getattr(self, "pid", 999) + 1
        pid = self.pid
        self.terminals[at] = {
            "address": at, "parent": parent, "state": "live" if live else "finished", "title": title or f"title of {at}",
            "status": {"state": status} if session else None, "cwd": "/w", "foreground": {"pid": pid}}
        if session:
            with open(os.path.join(self.claude, "sessions", f"{pid}.json"), "w", encoding="utf-8") as f:
                json.dump({"pid": pid, "sessionId": session}, f)

    def status(self, at, state):
        self.terminals[at]["status"] = {"state": state}

    def hook(self, event, terminal="t1", session=A, card=1):
        r = self.run_kanban(["hook"], json.dumps({"session_id": session, **event}), CLAUDECODE="1", HC_TERMINAL_ID=terminal)
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "", ""))
        problem = os.path.join(self.boards, ".hook-error")
        if os.path.exists(problem):
            with open(problem, encoding="utf-8") as f:
                self.fail(f.read())
        return self.card(card)["column"]

    def starts(self, at, session, parent, source="startup", **more):
        """Claude starts in a terminal that another one started."""
        self.terminal(at, session, parent, **more)
        self.hook({"hook_event_name": "SessionStart", "source": source, "cwd": "/w"}, at, session)

    def helpers(self, card_id=1):
        return [h["id"] for h in self.card(card_id)["helpers"]]

    def age(self):
        """Every link was made long ago."""
        path = os.path.join(self.boards, "sp1.json")
        with open(path, encoding="utf-8") as f:
            board = json.load(f)
        for c in board["cards"]:
            for link in kanban.links(c):
                link["linked"] = LATER
        with open(path, "w", encoding="utf-8") as f:
            json.dump(board, f)

    def main(self, column="executing", *link):
        """Card 1 with its main session A in t1."""
        self.terminal("t1", A)
        self.board("add", "Kanban mod", "--column", column)
        self.board("link", 1, "--terminal", "t1", "--session", A, *link)

    def with_helper(self, column="executing", status="working"):
        self.main(column)
        self.terminal("t2", B, status=status, title="docs worker")
        self.board("link", 1, "--terminal", "t2", "--helper")
        self.age()

    def watch(self):
        """A watch of card 1, looked at with the seconds since it started."""
        w = kanban.Watch(kanban.Store(self.boards), "sp1", 1)

        def look(at):
            with mock.patch.dict(os.environ, self.env(), clear=True):
                w.look(at)
            return self.card()["column"]
        return look


class Links(Helpers):
    def test_helpers_are_linked_beside_the_main_session_and_known_at_once(self):
        self.with_helper()
        card = self.card()
        self.assertEqual((card["session"]["id"], self.helpers()), (A, [B]))
        self.assertEqual((card["helpers"][0]["name"], card["helpers"][0]["parent"]), ("docs worker", None))
        rows = self.board("sessions", 1)
        self.assertEqual([(r["id"], r["current"], r["helper"], r["child"], r["started"]) for r in rows],
                         [(A, True, False, False, False), (B, False, True, False, False)])
        r = self.run_kanban(["board", "--space", "sp1", "sessions", 1])
        self.assertIn(f"{B}  work, linked by hand, ended, helper", r.stdout)

    def test_a_session_is_linked_to_a_card_once_and_has_one_unfinished_card(self):
        self.with_helper()
        for t in ("t1", "t2"):
            self.assertEqual(self.board("link", 1, "--terminal", t, "--helper", ok=False)["error"]["code"], "linked")
        self.board("add", "other")
        for more in ([], ["--helper"]):
            self.assertEqual(self.board("link", 2, "--terminal", "t2", *more, ok=False)["error"]["card"]["id"], 1)
        self.board("link", 2, "--terminal", "t2", "--take")
        self.assertEqual((self.helpers(), self.card(2)["session"]["terminal"]), ([], "t2"))

    def test_a_helper_of_a_finished_card_is_free(self):
        self.with_helper()
        self.board("move", 1, "done")
        self.board("add", "other")
        self.assertEqual(self.board("link", 2, "--terminal", "t2")["session"]["terminal"], "t2")

    def test_a_helper_linked_as_the_main_session_is_not_a_helper_any_more(self):
        self.with_helper()
        self.board("link", 1, "--terminal", "t2", "--session", B)
        self.assertEqual((self.card()["session"]["id"], self.helpers()), (B, []))

    def test_unlinking_the_main_session_keeps_the_helpers(self):
        self.with_helper()
        card = self.board("unlink", 1)
        card = self.card()
        self.assertEqual((card["session"], self.helpers()), (None, [B]))
        self.board("unlink", 1, "--session", B)
        self.assertEqual(self.helpers(), [])
        self.assertEqual([r["id"] for r in self.board("sessions", 1)], [A, B])
        self.assertEqual(self.board("unlink", 1, "--session", B, ok=False)["error"]["code"], "no-session")

    def test_make_main_swaps_them(self):
        self.with_helper()
        self.board("main", 1, "--session", B)
        self.assertEqual((self.card()["session"]["id"], self.helpers()), (B, [A]))
        self.assertEqual(self.hook(stop(), "t2", B), "executing", "the other one is live: it waits a moment")
        self.board("unlink", 1, "--session", A)
        self.assertEqual(self.hook(stop(), "t2", B), "review")

    def test_make_main_on_a_card_without_one(self):
        self.with_helper()
        self.board("unlink", 1)
        self.board("main", 1, "--session", "t2")
        self.assertEqual((self.card()["session"]["id"], self.helpers()), (B, []))

    def test_a_card_from_an_old_board_works(self):
        self.main()
        path = os.path.join(self.boards, "sp1.json")
        with open(path, encoding="utf-8") as f:
            board = json.load(f)
        for key in ("helpers", "unlinked", "asks", "waiting"):
            del board["cards"][0][key]
        board["cards"][0].update({"column": "stuck", "stuck": "Which port?"})
        board["cards"][0]["history"].append({"at": LATER, "by": "hook", "from": "executing", "to": "stuck", "note": "Which port?"})
        with open(path, "w", encoding="utf-8") as f:
            json.dump(board, f)
        self.assertEqual(self.hook(ask("Which port?", "80")), "executing")
        self.terminal("t2", B)
        self.board("link", 1, "--terminal", "t2", "--helper")
        self.assertEqual(self.helpers(), [B])

    def test_erasing_takes_a_helper_off_the_card_and_an_unfinished_card_holds_it(self):
        self.with_helper()
        self.board("add", "done one", "--column", "done")
        path = os.path.join(self.boards, "sp1.json")
        with open(path, encoding="utf-8") as f:
            board = json.load(f)
        board["cards"][1]["sessions"] = [{"id": B, "terminal": "t2", "role": "work", "started": True}]
        with open(path, "w", encoding="utf-8") as f:
            json.dump(board, f)
        self.assertIn("card #1", self.board("erase", 2, "--session", B)["failed"][0]["reason"])
        self.board("move", 1, "done")
        os.remove(os.path.join(self.claude, "sessions", "1001.json"))
        self.assertEqual(self.board("erase", 2, "--session", B)["erased"], [B])
        self.assertEqual(self.helpers(), [])


class HelperSide(Helpers):
    def test_a_helper_reads_the_card_ticks_steps_and_adds_them(self):
        self.with_helper()
        shown = self.agent("show", terminal="t2", session=B)
        self.assertIn("You help with this card", shown)
        self.assertNotIn("kanban edit", shown)
        self.agent("step", "add", "one", "two", terminal="t2", session=B)
        self.agent("step", "done", 1, 2, terminal="t2", session=B)
        self.agent("step", "undo", 2, terminal="t2", session=B)
        self.assertEqual([s["done"] for s in self.card()["checklist"]], [True, False])

    def test_the_rest_is_the_main_sessions(self):
        self.with_helper()
        self.board("step", 1, "add", "one")
        before = self.card()
        for args in (["edit", "--title", "x"], ["step", "rm", 1], ["step", "edit", 1, "x"], ["stuck", "x"], ["review", "x"]):
            self.assertIn("helps with the card", self.agent(*args, terminal="t2", session=B, ok=False), args)
        self.assertEqual(self.card(), before)
        self.assertEqual(len(self.board("ls")["cards"]), 1)

    def test_a_helper_files_an_idea(self):
        self.with_helper()
        self.assertIn("Filed #2", self.agent("idea", "x", terminal="t2", session=B))
        self.assertEqual((self.card(2)["fromCard"], self.card(2)["fromSession"]), (1, B))

    def test_a_helper_does_not_agree_to_a_plan(self):
        self.with_helper("ideas")
        self.assertEqual(self.hook(ask("Do you agree with this plan?", "I agree"), "t2", B), "ideas")
        self.assertEqual(self.hook(ask("Do you agree with this plan?", "I agree")), "tasks")


class Children(Helpers):
    def test_a_child_that_starts_is_linked_at_any_depth(self):
        self.main("executing", "--started")
        self.starts("t2", B, "t1", title="docs worker")
        self.terminal("t3", None, "t2")  # a shell between them
        self.starts("t4", C, "t3")
        self.assertEqual([(h["id"], h["parent"], h["started"], h["name"]) for h in self.card()["helpers"]],
                         [(B, "t1", True, "docs worker"), (C, "t2", True, "title of t4")])
        self.assertEqual([r["child"] for r in self.board("sessions", 1)], [False, True, True])

    def test_children_that_run_already_come_with_their_parent(self):
        self.terminal("t2", B, "t1")
        self.terminal("t3", C, "t2", live=False)
        self.terminal("t4", D, "t3")   # its parent has ended
        self.terminal("t5", None, "t1")  # no Claude in it
        self.terminal("t6", "x")       # somebody else's
        self.main()
        self.assertEqual([(h["id"], h["started"]) for h in self.card()["helpers"]], [(B, False), (D, False)])

    def test_children_of_a_helper_too(self):
        self.main()
        self.terminal("t2", B)
        self.terminal("t3", C, "t2")
        self.board("link", 1, "--terminal", "t2", "--helper")
        self.assertEqual([(h["id"], h["parent"]) for h in self.card()["helpers"]], [(B, None), (C, "t2")])

    def test_one_that_was_unlinked_stays_so_with_what_comes_from_it(self):
        self.main()
        self.starts("t2", B, "t1")
        self.board("unlink", 1, "--session", B)
        self.starts("t2", B, "t1", source="resume")
        self.starts("t3", C, "t2")
        self.hook(stop())
        self.assertEqual(self.helpers(), [])
        self.board("link", 1, "--terminal", "t2", "--helper")
        self.assertEqual(self.helpers(), [B, C], "until the user links it")

    def test_one_with_its_own_unfinished_card_is_left_alone(self):
        self.main()
        self.board("add", "other", "--column", "executing")
        self.terminal("t2", B)
        self.board("link", 2, "--terminal", "t2", "--session", B)
        self.terminals["t2"]["parent"] = "t1"
        self.starts("t3", C, "t2")
        self.hook(stop())
        self.assertEqual((self.helpers(), self.helpers(2)), ([], [C]), "its own children go to its card")

    def test_a_finished_card_and_other_terminals_link_nothing(self):
        self.main()
        self.starts("t8", C, None)
        self.starts("t9", D, "t8")
        self.board("move", 1, "done")
        self.starts("t2", B, "t1")
        self.assertEqual(self.helpers(), [])

    def test_a_claude_inside_the_main_terminal_is_no_child(self):
        self.main()
        self.hook({"hook_event_name": "SessionStart", "source": "startup"}, "t1", B)
        self.assertEqual((self.card()["session"]["id"], self.helpers()), (A, []))

    def test_core_is_not_asked_when_no_card_is_linked(self):
        self.board("add", "a")
        self.starts("t2", B, "t1")
        self.assertEqual(self.asked, [])

    def test_clear_and_resuming_elsewhere_keep_a_helper(self):
        self.main()
        self.starts("t2", B, "t1")
        self.hook({"hook_event_name": "SessionStart", "source": "clear"}, "t2", C)
        self.assertEqual(self.helpers(), [C])
        self.starts("t7", C, None, source="resume")
        self.assertEqual([(h["id"], h["terminal"]) for h in self.card()["helpers"]], [(C, "t7")])
        self.assertEqual([r["id"] for r in self.board("sessions", 1)], [A, B, C])

    def test_a_child_started_just_before_the_main_session_stops_is_waited_for(self):
        self.main()
        self.terminal("t2", B, "t1", status="working")
        self.assertEqual(self.hook(stop()), "executing")
        self.assertEqual((self.helpers(), self.watches), ([B], [("sp1", 1)]))


class Waiting(Helpers):
    def test_the_card_waits_for_a_working_helper_and_then_follows_the_steps(self):
        for ticked, column in ((True, "review"), (False, "stuck")):
            with self.subTest(column):
                if ticked:
                    self.with_helper()
                    self.board("step", 1, "add", "one")
                    self.board("step", 1, "done", 1)
                else:
                    self.board("move", 1, "executing")
                    self.board("step", 1, "undo", 1)
                    self.status("t2", "working")
                self.assertEqual(self.hook(stop("Started the docs worker.")), "executing")
                look = self.watch()
                self.assertEqual([look(0), look(1000)], ["executing"] * 2)
                self.status("t2", "idle")
                self.assertEqual([look(1003), look(1006)], ["executing"] * 2, "it may wake the main session")
                self.assertEqual(look(1020), column)
                self.assertEqual(self.card()["result" if ticked else "stuck"], "Started the docs worker.")
                self.assertIsNone(self.card()["waiting"])

    def test_what_helpers_said_last_is_added(self):
        self.with_helper()
        self.hook(stop("The docs worker still works."))
        self.hook(stop("Half way."), "t2", B)
        self.hook(stop("The docs are done."), "t2", B)
        self.status("t2", "idle")
        look = self.watch()
        self.assertEqual([look(0), look(15)], ["executing", "review"])
        self.assertEqual(self.card()["result"], "The docs worker still works.\n\ndocs worker: The docs are done.")

    def test_a_main_session_that_goes_on_is_not_waited_for_any_more(self):
        self.with_helper()
        self.hook(stop())
        look = self.watch()
        self.status("t2", "idle")
        look(0)
        self.assertEqual(self.hook(PROMPT), "executing")
        self.assertIsNone(self.card()["waiting"])
        self.assertEqual(look(100), "executing")

    def test_a_main_session_that_works_again_is_seen_in_its_terminal(self):
        self.with_helper(status="idle")
        self.hook(stop())
        self.status("t1", "working")
        look = self.watch()
        self.assertEqual([look(0), look(100)], ["executing"] * 2)

    def test_a_helper_that_is_killed_is_not_waited_for(self):
        self.with_helper()
        self.hook(stop())
        self.terminals["t2"].update(state="finished", status=None)
        look = self.watch()
        self.assertEqual([look(0), look(15)], ["executing", "review"])

    def test_closed_helpers_change_nothing(self):
        self.with_helper()
        self.terminals["t2"].update(state="finished", status=None)
        self.assertEqual(self.hook(stop()), "review")
        self.assertEqual(self.watches, [])

    def test_a_helper_with_work_in_the_background_still_works(self):
        self.with_helper(status="idle")
        self.hook({**stop(), "background_tasks": [{"id": "b"}]}, "t2", B)
        self.hook(stop())
        look = self.watch()
        self.assertEqual([look(0), look(100)], ["executing"] * 2)
        self.hook(stop(), "t2", B)
        self.assertEqual([look(101), look(120)], ["executing", "review"])

    def test_a_helper_that_stops_moves_nothing(self):
        self.with_helper()
        for event in (stop(), ERROR, PROMPT, TOOL):
            self.assertEqual(self.hook(event, "t2", B), "executing")

    def test_another_main_session_ends_the_waiting(self):
        self.with_helper()
        self.hook(stop())
        self.board("link", 1, "--terminal", "t1", "--session", A)
        self.assertTrue(self.card()["waiting"], "the same session")
        self.board("link", 1, "--terminal", "t9", "--session", "99999999-9999-4999-8999-999999999999")
        self.assertIsNone(self.card()["waiting"])

    def test_a_move_by_the_user_ends_the_waiting(self):
        self.with_helper()
        self.hook(stop())
        self.board("move", 1, "tasks")
        self.assertIsNone(self.card()["waiting"])

    def test_the_watch_ends_when_there_is_nothing_to_wait_for(self):
        self.with_helper()
        self.hook(stop())
        self.terminals["t2"].update(state="finished", status=None)
        clock = iter(range(0, 1000, 7))
        with mock.patch.dict(os.environ, self.env(), clear=True), mock.patch.object(kanban.time, "sleep"), \
             mock.patch.object(kanban.time, "monotonic", lambda: next(clock)):
            kanban.watch(kanban.Store(self.boards), "sp1", 1)
        self.assertEqual(self.card()["column"], "review")
        self.assertEqual([f for f in os.listdir(self.boards) if f.startswith(".watch")], [])


class Asks(Helpers):
    def test_a_question_of_a_helper_is_stuck_until_it_is_answered(self):
        self.with_helper()
        self.assertEqual(self.hook(ask("Which port?"), "t2", B), "stuck")
        self.assertEqual(self.card()["stuck"], "docs worker: Which port?")
        self.terminals["t2"]["name"] = "docs"
        self.hook(ask("Which port?", "80"), "t2", B)
        self.hook(ask("Which port?"), "t2", B)
        self.assertEqual(self.card()["stuck"], "docs: Which port?", "a name it was given comes first")
        self.assertEqual(self.watches[:1], [("sp1", 1)])
        self.assertEqual(self.hook(TOOL), "stuck", "the main session goes on meanwhile")
        self.assertEqual(self.hook(PROMPT), "stuck")
        self.assertEqual(self.hook(ask("Which port?", "80"), "t2", B), "executing")

    def test_a_permission_of_a_helper(self):
        self.with_helper()
        self.terminals["t2"]["status"] = {"state": "blocked", "kind": "permission", "msg": "approve Write: /a"}
        self.assertEqual(self.hook(PERMISSION, "t2", B), "stuck")
        self.assertEqual(self.card()["stuck"], "docs worker: Needs your permission: approve Write: /a")
        self.assertEqual(self.hook(TOOL, "t2", B), "executing")

    def test_everyone_who_asks_has_to_be_answered(self):
        self.with_helper()
        self.hook(ask("Which port?"), "t2", B)
        self.hook(ask("Tea?"))
        self.assertEqual(self.card()["stuck"], "docs worker: Which port?\n\nTea?")
        self.assertEqual(self.hook(ask("Which port?", "80"), "t2", B), "stuck")
        self.assertEqual(self.card()["stuck"], "Tea?")
        self.assertEqual(self.hook(ask("Tea?", "yes")), "executing")

    def test_the_main_session_stops_while_a_helper_asks(self):
        self.with_helper(status="blocked")
        self.hook(ask("Which port?"), "t2", B)
        self.assertEqual(self.hook(stop()), "stuck")
        self.assertEqual(self.card()["stuck"], "docs worker: Which port?")
        look = self.watch()
        self.assertEqual([look(0), look(100)], ["stuck"] * 2)
        self.status("t2", "working")
        self.assertEqual(self.hook(ask("Which port?", "80"), "t2", B), "executing")
        self.status("t2", "idle")
        self.assertEqual([look(101), look(120)], ["executing", "review"])

    def test_a_question_that_was_dismissed_is_not_waited_for(self):
        self.with_helper(status="blocked")
        self.hook(ask("Which port?"), "t2", B)
        self.status("t2", "idle")
        look = self.watch()
        self.assertEqual([look(0), look(15)], ["stuck", "executing"])

    def test_unlinking_the_helper_that_asks_goes_on(self):
        self.with_helper()
        self.hook(ask("Which port?"), "t2", B)
        self.board("unlink", 1, "--session", B)
        self.assertEqual(self.card()["column"], "executing")

    def test_an_error_of_the_main_session_stays_when_the_helper_is_answered(self):
        self.with_helper()
        self.hook(ask("Which port?"), "t2", B)
        self.hook(ERROR)
        self.assertEqual(self.hook(ask("Which port?", "80"), "t2", B), "stuck")
        self.assertEqual(self.hook(PROMPT), "executing")

    def test_a_card_the_user_put_in_stuck_is_not_moved_by_a_helper(self):
        self.with_helper()
        self.board("move", 1, "stuck", "--note", "wait for me")
        for event in (ask("Which port?"), ask("Which port?", "80"), PROMPT, stop()):
            self.assertEqual(self.hook(event, "t2", B), "stuck")
        self.assertEqual(self.card()["stuck"], "wait for me")


class Core(Case):
    def test_what_herdr_core_answers_is_read_and_a_failure_is_nothing(self):
        fake = os.path.join(self.home, "hc")
        for script, answer in (('echo "{\\"address\\": \\"$2\\"}"', {"address": "t5"}), ('echo "{\\"error\\": {}}"; exit 3', {}), ("echo oops", {})):
            with open(fake, "w", encoding="utf-8") as f:
                f.write(f"#!/bin/sh\n{script}\n")
            os.chmod(fake, 0o755)
            with mock.patch.dict(os.environ, self.env(PATH=f"{self.home}:/usr/bin:/bin"), clear=True):
                self.assertEqual(kanban.hc("get", "t5"), answer)
        with mock.patch.dict(os.environ, self.env(), clear=True):
            self.assertEqual(kanban.hc("get", "t5"), {})


if __name__ == "__main__":
    unittest.main()
