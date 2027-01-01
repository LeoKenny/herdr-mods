"""The model and effort of a card, and "Just do it": a first session looks into an idea, and a second one
does the work or the card goes back to Ideas. herdr-core is the stand-in of test_needs.py.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import os
from unittest import mock

from test_accept import git
from test_kanban import A, B, kanban
from test_needs import STOP, Needs

PINNED = {"ANTHROPIC_DEFAULT_OPUS_MODEL": "claude-opus-5-5", "ANTHROPIC_DEFAULT_SONNET_MODEL": "claude-sonnet-5-5", "ANTHROPIC_DEFAULT_HAIKU_MODEL": "claude-haiku-5-5"}
SETUPS = json.dumps({"look": {"model": "sonnet", "effort": "medium", "mode": "auto"}, "work": {"model": "task", "effort": "task", "mode": "auto"}})
QUESTION = {"hook_event_name": "PreToolUse", "tool_name": "AskUserQuestion", "tool_input": {"questions": [{"question": "Red or blue?"}]}}
AGREED = {"hook_event_name": "PostToolUse", "tool_name": "AskUserQuestion", "tool_response": {"answers": {kanban.AGREE_QUESTION: kanban.AGREE_ANSWER}}}


class Choice(Needs):
    def test_the_session_writes_it_with_a_reason(self):
        self.linked("ideas")
        self.agent("edit", "--model", "sonnet", "--effort", "high", "--why", "many callers")
        self.assertEqual(self.card()["choice"], {"model": "sonnet", "effort": "high", "why": "many callers"})
        self.assertIn("Model and effort: Sonnet · High (many callers)", self.agent())

    def test_another_choice_drops_the_reason_and_empty_clears_it(self):
        self.board("add", "a")
        self.board("edit", 1, "--model", "haiku", "--effort", "low", "--why", "one word")
        self.board("edit", 1, "--model=opus")
        self.assertEqual(self.card()["choice"], {"model": "opus", "effort": "low", "why": None})
        self.board("edit", 1, "--model=", "--effort=")
        self.assertIsNone(self.card()["choice"])
        self.assertEqual(self.run_kanban(["board", "--space", "sp1", "edit", 1, "--model", "gpt"]).returncode, 2)

    def test_planning_asks_for_it(self):
        self.linked("ideas")
        self.assertIn("--model haiku|sonnet|opus", self.agent())

    def start(self, setup, *choice):
        self.cards("review", "tasks", project=self.plain)
        if choice:
            self.board("edit", 2, "--model", choice[0], "--effort", choice[1])
        self.needs(2, 1)
        self.board("move", 2, "executing", "--setup", json.dumps(setup))
        self.board("accept", 1)
        self.launch()
        return [str(x) for x in self.runs[0]]

    def test_the_work_starts_with_it(self):
        run = self.start({"model": "task", "effort": "task", "mode": ""}, "haiku", "low")
        self.assertIn("--model=haiku", run)
        self.assertIn("--effort=low", run)
        self.assertEqual(self.card(2)["session"]["setup"], "Haiku · Low")

    def test_a_fixed_setting_wins(self):
        run = self.start({"model": "opus", "effort": "task", "mode": ""}, "haiku", "low")
        self.assertIn("--model=opus", run)
        self.assertIn("--effort=low", run)

    def test_without_one_claudes_settings_count(self):
        run = self.start({"model": "task", "effort": "task", "mode": ""})
        self.assertFalse([x for x in run if x.startswith(("--model", "--effort"))])


class FullSetup(Needs):
    """Sessions start lean, unless the card has the full setup."""

    def start(self, *edit):
        self.board("add", "first", "--column", "review")
        self.board("add", "a", "--column", "tasks", "--project", self.plain)
        if edit:
            self.board("edit", 2, *edit)
        self.needs(2, 1)
        self.queue(2)
        self.board("accept", 1)
        self.assertTrue(self.launch())
        return [str(x) for x in self.runs[0]]

    def test_lean_is_the_default(self):
        run = self.start()
        for want in kanban.LEAN:
            self.assertIn(want, run)
        settings = json.loads(kanban.LEAN[0].removeprefix("--settings="))
        self.assertTrue(settings["disableBundledSkills"] and settings["disableClaudeAiConnectors"])
        self.assertEqual(settings["env"], PINNED)
        self.assertTrue(run[-1].startswith("Do card #2"), "the message stays last")

    def test_a_card_with_the_full_setup_has_everything(self):
        run = self.start("--full")
        self.assertEqual([x for x in run if x.startswith("--settings") or x == "--no-chrome"], kanban.FULL)
        self.assertEqual(json.loads(kanban.FULL[0].removeprefix("--settings=")), {"env": PINNED}, "only the versions of the models")

    def test_resumed_it_follows_the_card_as_it_is_then(self):
        self.start()
        card = self.card(2)
        for flag, lean in (("--full", False), ("--lean", True)):
            self.board("edit", 2, flag)
            self.state = None  # closed
            with mock.patch.object(kanban, "wait_for_claude", lambda t: None), mock.patch.dict(os.environ, self.env(), clear=True):
                kanban.go_on(kanban.Store(self.boards, launches=False), "sp1", 2, "go on", {})
            run = [str(x) for x in self.runs[-1]]
            self.assertIn(card["session"]["id"], run)
            self.assertEqual([x for x in run if x.startswith("--settings") or x == "--no-chrome"], kanban.LEAN if lean else kanban.FULL, flag)

    def test_the_session_and_the_user_switch_it(self):
        self.linked("ideas")
        self.assertIn("kanban edit --full", self.agent())
        self.assertNotIn("Full setup:", self.agent())
        self.agent("edit", "--full")
        self.assertIs(self.card()["full"], True)
        self.assertIn("Full setup:", self.agent())
        self.agent("edit", "--title", "other")
        self.assertIs(self.card()["full"], True, "another edit leaves it")
        self.board("edit", 1, "--lean")
        self.assertIs(self.card()["full"], False)
        self.assertEqual(self.run_kanban(["board", "--space", "sp1", "edit", 1, "--full", "--lean"]).returncode, 2)


class Haiku(Needs):
    """A work session on Haiku gets directions by itself."""

    def told(self, column, setup):
        self.linked(column)
        self.board("link", 1, "--terminal", "t1", "--session", A, *(["--setup", setup] if setup else []))
        return "Read the whole function you change" in self.agent()

    def test_at_work(self):
        self.assertTrue(self.told("executing", "Haiku · Low · Auto"))

    def test_not_with_another_model(self):
        self.assertFalse(self.told("executing", "Sonnet · High"))

    def test_not_without_one(self):
        self.assertFalse(self.told("executing", None))

    def test_not_while_it_is_planned(self):
        self.assertFalse(self.told("ideas", "Haiku · Low"))


class StillPlanning(Needs):
    """The card is moved to Executing while the session that planned it still says its last words."""

    def setUp(self):
        super().setUp()
        self.linked("tasks")
        self.agent()
        self.board("move", 1, "executing")

    def test_its_end_doesnt_move_the_card(self):
        self.hook(STOP)
        self.assertEqual(self.card()["column"], "executing")

    def test_once_it_is_told_to_do_the_work_its_end_counts(self):
        self.hook({"hook_event_name": "UserPromptSubmit"})
        self.hook(STOP)
        self.assertEqual(self.card()["column"], "review")

    def test_and_so_it_does_later(self):
        with mock.patch.object(kanban, "STILL_PLANNING", 0):
            self.hook(STOP)
        self.assertEqual(self.card()["column"], "review")


class Quick(Needs):
    def setUp(self):
        super().setUp()
        self.board("add", "rename it", "--project", self.plain)

    def quick(self, *more, card_id=1):
        return self.board("move", card_id, "executing", "--quick", "--setup", SETUPS, *more)

    def look(self, *more):
        """The card with its first session at work; returns that session's id."""
        self.quick(*more)
        self.launch()
        return self.card()["session"]["id"]

    def write(self, session):
        self.agent("edit", "--append", "In a.py", "--model", "haiku", "--effort", "low", "--why", "one word", terminal="t51", session=session)
        self.agent("step", "add", "rename", terminal="t51", session=session)

    def worked(self):
        """The card with its second session at work."""
        first = self.look()
        self.write(first)
        self.agent("simple", terminal="t51", session=first)
        with mock.patch.object(kanban, "session_in", lambda t: {"id": first}):
            self.assertTrue(self.launch())
        return first, self.card()["session"]["id"]


class Looking(Quick):
    def test_the_first_session(self):
        first = self.look()
        run, card = [str(x) for x in self.runs[0]], self.card()
        for want in ("--model=sonnet", "--effort=medium", "--permission-mode=auto", "--disallowedTools=Edit,Write,NotebookEdit", first):
            self.assertIn(want, run)
        self.assertTrue(run[-1].startswith("Look into card #1"))
        self.assertEqual((card["column"], card["queued"], card["quick"]["phase"], card["sessions"][0]["role"]), ("executing", None, "look", "plan"))
        self.assertFalse(kanban.worked_before(card))
        self.assertIn("kanban not-simple", self.agent(terminal="t51", session=first))
        self.assertIn(kanban.LEAN[0], run)

    def test_on_haiku_it_isnt_told_how_to_work(self):
        self.board("move", 1, "executing", "--quick", "--setup", json.dumps({"look": {"model": "haiku"}, "work": {}}))
        self.launch()
        self.assertEqual(self.card()["session"]["setup"], "Haiku")
        self.assertNotIn(kanban.HAIKU, self.agent(terminal="t51", session=self.card()["session"]["id"]))

    def test_it_gets_no_worktree(self):
        git(self.plain, "init", "-q", "-b", "main")
        git(self.plain, "commit", "-q", "--allow-empty", "-m", "first")
        self.look()
        self.assertFalse([x for x in self.runs[0] if str(x).startswith("--worktree")])

    def test_only_from_ideas(self):
        self.board("move", 1, "tasks")
        r = self.board("move", 1, "executing", "--quick", "--setup", SETUPS, ok=False)
        self.assertEqual((r["error"]["code"], self.card()["column"]), ("wrong-column", "tasks"))

    def test_nothing_starts_before_the_time_to_undo_is_over(self):
        self.quick("--hold")
        self.assertFalse(self.launch())
        self.board("move", 1, "ideas", "--undo")
        self.assertIsNone(self.card()["quick"])
        self.quick("--hold")
        self.board("release", 1)
        self.assertTrue(self.launch())
        self.assertEqual(len(self.runs), 1)

    def test_it_waits_for_the_cards_it_depends_on(self):
        self.board("add", "first", "--column", "review")
        self.needs(1, 2)
        self.quick()
        self.assertFalse(self.launch())
        self.board("accept", 2)
        self.assertTrue(self.launch())

    def test_it_waits_for_no_folder_and_holds_none(self):
        self.board("add", "other", "--column", "executing", "--project", self.plain)
        self.board("link", 2, "--terminal", "t2", "--session", B)
        self.quick()
        self.assertTrue(self.launch())
        board = self.board("ls")
        self.assertEqual(kanban.in_the_way(board, kanban.find(board, 1))["id"], 2)
        self.assertIsNone(kanban.in_the_way(board, kanban.find(board, 2)))

    def test_the_settings_of_this_machine_are_the_default(self):
        self.board("move", 1, "executing", "--quick")
        self.assertEqual({k: self.card()["quick"][k] for k in ("look", "work")}, json.loads(SETUPS))

    def test_a_failed_start_looks_again(self):
        self.fails = "no room"
        self.quick()
        self.launch()
        self.assertEqual((self.card()["column"], self.card()["quick"]["phase"]), ("stuck", "look"))
        self.assertIn("no room", self.card()["stuck"])
        self.fails = None
        self.board("move", 1, "executing")
        self.assertTrue(self.launch())
        self.assertTrue(self.runs[0][-1].startswith("Look into"))

    def test_a_first_session_that_asks_before_it_starts(self):
        self.state = "blocked"
        first = self.look()
        self.assertEqual(self.card()["column"], "stuck")
        self.state = "idle"
        self.board("move", 1, "executing")
        self.launch()
        self.assertEqual((len(self.runs), self.card()["session"]["id"]), (1, first), "answered: it is told again")
        self.board("move", 1, "stuck")
        self.state = None  # it ended there
        self.board("move", 1, "executing")
        with mock.patch.object(kanban, "wait_for_claude", lambda t: None):
            self.launch()
        self.assertEqual(len(self.runs), 2)
        self.assertNotEqual(self.card()["session"]["id"], first)

    def test_a_session_that_asked_for_permission_goes_on_looking(self):
        first = self.look()
        self.hook({"hook_event_name": "Notification", "notification_type": "permission_prompt"}, first, "t51")
        self.assertEqual(self.card()["column"], "stuck")
        self.hook({"hook_event_name": "PostToolUse", "tool_name": "Bash"}, first, "t51")
        self.assertEqual((self.card()["column"], self.card()["quick"]["phase"]), ("executing", "look"))
        self.assertFalse(kanban.worked_before(self.card()))


class Simple(Quick):
    def test_all_has_to_be_on_the_card(self):
        first = self.look()
        self.assertIn("a description, steps, the model, the effort", self.agent("simple", terminal="t51", session=first, ok=False))
        self.assertEqual(self.card()["quick"]["phase"], "look")

    def test_the_second_session_does_the_work_and_the_first_is_closed(self):
        first, second = self.worked()
        run, card = [str(x) for x in self.runs[1]], self.card()
        self.assertNotEqual(first, second)
        for want in ("--model=haiku", "--effort=low", "--permission-mode=auto"):
            self.assertIn(want, run)
        self.assertFalse([x for x in run if x.startswith("--disallowedTools")])
        self.assertTrue(run[-1].startswith("Do card #1"))
        self.assertIn(("t51",), self.sent, "hc kill")
        self.assertEqual([(s["id"], s["role"]) for s in card["sessions"]], [(first, "plan"), (second, "work")])
        text = self.agent(terminal="t52", session=second)
        self.assertIn("What I decided", text)
        self.assertIn("Read the whole function you change", text, "it runs on Haiku")

    def test_the_card_stays_in_executing_during_the_handover(self):
        first = self.look()
        self.write(first)
        self.agent("simple", terminal="t51", session=first)
        self.hook(STOP, first, "t51")
        self.assertEqual(self.card()["column"], "executing")
        self.launch()
        self.hook(STOP, first, "t51")
        self.assertEqual(self.card()["column"], "executing")

    def test_a_terminal_with_something_else_is_left_alone(self):
        first = self.look()
        self.write(first)
        self.agent("simple", terminal="t51", session=first)
        with mock.patch.object(kanban, "session_in", lambda t: {"id": B}):
            self.launch()
        self.assertEqual(self.sent, [])

    def test_the_work_goes_to_review_and_sent_back_it_goes_on(self):
        _, second = self.worked()
        self.agent("step", "done", 1, terminal="t52", session=second)
        self.hook(STOP, second, "t52")
        self.assertEqual((self.card()["column"], self.card()["result"]), ("review", "finished"))
        self.board("move", 1, "tasks", "--note", "more")
        self.assertTrue(kanban.worked_before(self.card()))
        self.assertIsNone(self.board("move", 1, "executing")["queued"])

    def test_a_question_halfway_puts_it_in_stuck(self):
        _, second = self.worked()
        self.hook(QUESTION, second, "t52")
        self.assertEqual((self.card()["column"], self.card()["stuck"]), ("stuck", "Red or blue?"))

    def test_when_the_work_cant_start_only_the_work_is_started_again(self):
        first = self.look()
        self.write(first)
        self.agent("simple", terminal="t51", session=first)
        self.fails = "no room"
        self.launch()
        card = self.card()
        self.assertEqual((card["column"], card["quick"]["phase"], card["session"]["id"]), ("stuck", "work", first))
        self.fails = None
        self.board("move", 1, "executing")
        self.launch()
        self.assertTrue(self.runs[-1][-1].startswith("Do card #1"))

    def test_a_fixed_work_setting_wins(self):
        self.board("move", 1, "executing", "--quick", "--setup", json.dumps({"look": {}, "work": {"model": "opus", "effort": "task", "mode": "auto"}}))
        self.launch()
        first = self.card()["session"]["id"]
        self.write(first)
        self.agent("simple", terminal="t51", session=first)
        self.launch()
        self.assertIn("--model=opus", self.runs[1])
        self.assertIn("--effort=low", self.runs[1])


class NotSimple(Quick):
    def back(self):
        card = self.card()
        self.assertEqual((card["column"], card["quick"], card["queued"]), ("ideas", None, None))
        self.assertFalse(kanban.worked_before(card))
        return card["unsure"]

    def test_it_goes_back_with_the_reason_and_is_a_normal_card_then(self):
        first = self.look()
        self.assertIn(kanban.AGREE_QUESTION, self.agent("not-simple", "Two buttons have that name", terminal="t51", session=first))
        self.assertEqual(self.back(), "Two buttons have that name")
        self.hook(QUESTION, first, "t51")
        self.hook(STOP, first, "t51")
        self.assertEqual(self.card()["column"], "ideas")
        self.hook(AGREED, first, "t51")
        card = self.card()
        self.assertEqual((card["column"], card["unsure"]), ("tasks", None))
        self.assertFalse(kanban.worked_before(card), "so its work begins in a new session")

    def test_a_question_or_an_end_without_an_answer_means_not_simple(self):
        first = self.look()
        self.hook(QUESTION, first, "t51")
        self.assertEqual(self.back(), "Red or blue?")
        again = self.look()
        self.hook({**STOP, "background_tasks": [{}]}, again, "t52")
        self.assertEqual(self.card()["column"], "executing")
        self.hook(STOP, again, "t52")
        self.assertEqual(self.back(), "finished")

    def test_only_the_first_session_says_it(self):
        _, second = self.worked()
        for command in (["simple"], ["not-simple", "no"]):
            self.agent(*command, terminal="t52", session=second, ok=False)
        self.assertEqual(self.card()["column"], "executing")

    def test_the_user_can_take_it_over(self):
        self.look()
        self.board("move", 1, "tasks")
        self.assertIsNone(self.card()["quick"])


del Needs, Quick  # they have no tests of their own
