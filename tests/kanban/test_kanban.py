"""The kanban command: storage, the agent's side and the user's side.

    python3 -I -m unittest discover -s tests/kanban
"""
import contextlib
import fcntl
import importlib.machinery
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import types
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "..", "services", "kanban", "kanban")

A = "11111111-1111-4111-8111-111111111111"
B = "22222222-2222-4222-8222-222222222222"

sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("kanban", SCRIPT)
kanban = importlib.util.module_from_spec(importlib.util.spec_from_loader("kanban", loader))
loader.exec_module(kanban)


class Case(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = self.tmp.name
        self.boards = os.path.join(self.home, "app", "data", "kanban", "boards")
        self.closes = []  # what a card that entered Done asked for: test_close.py carries it out
        patch = mock.patch.object(kanban, "start_close", lambda *a: self.closes.append(a))
        patch.start()
        self.addCleanup(patch.stop)

    def tearDown(self):
        self.tmp.cleanup()

    def env(self, **extra):
        # Only what the test sets: the session running the tests must not leak in.
        return {"HOME": self.home, "HERDR_APP_HOME": os.path.join(self.home, "app"),
                "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", **extra}

    def run_kanban(self, args, stdin="", **env):
        """Runs the command in this process: starting Python for each one is slow."""
        out, err, code = io.StringIO(), io.StringIO(), 0
        with mock.patch.dict(os.environ, self.env(**env), clear=True), \
             mock.patch.object(sys, "argv", ["kanban", *map(str, args)]), \
             mock.patch.object(sys, "stdin", io.StringIO(stdin)), \
             contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                kanban.main()
            except SystemExit as e:
                code = e.code or 0
        return types.SimpleNamespace(returncode=code, stdout=out.getvalue(), stderr=err.getvalue())

    def board(self, *args, space="sp1", ok=True, stdin=""):
        """A command of the user; returns its JSON."""
        r = self.run_kanban(["board", "--space", space, "--json", *args], stdin)
        self.assertEqual(r.returncode, 0 if ok else 1, r.stdout + r.stderr)
        return json.loads(r.stdout)

    def agent(self, *args, terminal="t1", session=A, ok=True, stdin=""):
        """A command of an agent; returns what it printed."""
        r = self.run_kanban(args, stdin, CLAUDECODE="1", HC_TERMINAL_ID=terminal, CLAUDE_CODE_SESSION_ID=session)
        self.assertEqual(r.returncode, 0 if ok else 1, r.stdout + r.stderr)
        return r.stdout if ok else r.stderr

    def card(self, card_id=1, space="sp1"):
        return self.board("show", card_id, space=space)

    def order(self, column, space="sp1"):
        return [c["id"] for c in self.board("ls", space=space)["cards"] if c["column"] == column]

    def linked(self, column="executing", **link):
        """Card 1 in a column, linked to the agent's session."""
        self.board("add", "Kanban mod", "--column", column)
        self.board("link", 1, "--terminal", link.get("terminal", "t1"))


class UserSide(Case):
    def test_a_new_card_goes_to_ideas_and_is_stored_per_space(self):
        card = self.board("--name", "APT", "--folder", "/w", "add", "  Fix   login ", "--desc", "why")
        self.assertEqual((card["id"], card["title"], card["description"], card["column"], card["createdBy"]),
                         (1, "Fix login", "why", "ideas", "you"))
        with open(os.path.join(self.boards, "sp1.json"), encoding="utf-8") as f:
            saved = json.load(f)
        self.assertEqual(saved["space"], {"id": "sp1", "name": "APT", "folder": "/w"})
        self.assertEqual(self.board("ls", space="sp2")["cards"], [])

    def test_texts_that_look_like_options(self):
        """As the mod passes them: args.add, addStep and editStep in board.js."""
        self.assertEqual(self.board("add", "--column=tasks", "--", "-h is broken ")["title"], "-h is broken")
        self.board("step", 1, "add", "--", "--help me ")
        card = self.board("step", 1, "edit", 1, "--", "-h ")
        self.assertEqual([s["text"] for s in card["checklist"]], ["-h"])

    def test_standard_input_is_read_before_the_board_is_locked(self):
        self.board("add", "x")
        for args in (["edit", 1, "--desc=-"], ["step", 1, "add", "-"]):
            locked = []

            class Slow(io.StringIO):
                def read(inner, *a):
                    with open(os.path.join(self.boards, ".lock"), "a") as f:
                        try:
                            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                            locked.append(False)
                        except BlockingIOError:
                            locked.append(True)
                    return super().read(*a)

            with mock.patch.object(io, "StringIO", Slow):
                self.board(*args, stdin="text")
            self.assertFalse(locked[0], args)  # later ones read what came
        self.assertEqual((self.card()["description"], self.card()["checklist"][0]["text"]), ("text", "text"))

    def test_ids_are_not_reused(self):
        self.board("add", "a")
        self.board("add", "b")
        self.board("rm", 2)
        self.assertEqual(self.board("add", "c")["id"], 3)

    def test_every_column_can_be_reached_and_the_move_is_recorded(self):
        self.board("add", "a")
        for column in ["tasks", "done", "executing", "review", "stuck", "ideas"]:
            self.assertEqual(self.board("move", 1, column)["column"], column)
        moves = [(h["from"], h["to"]) for h in self.card()["history"]]
        self.assertEqual(moves[:3], [(None, "ideas"), ("ideas", "tasks"), ("tasks", "done")])

    def test_a_move_back_can_take_back_the_start(self):
        self.board("add", "a", "--column", "tasks")
        self.board("move", 1, "executing")
        self.board("move", 1, "tasks", "--undo")
        self.board("move", 1, "executing")
        history = self.card()["history"]
        self.assertTrue(history[-2]["undo"])
        self.assertNotIn("undo", history[-1])
        self.assertEqual(self.card()["column"], "executing")

    def test_order_inside_a_column(self):
        for t in "abc":
            self.board("add", t, "--column", "tasks")
        self.board("move", 3, "tasks", "--before", 1)
        self.assertEqual(self.order("tasks"), [3, 1, 2])
        self.board("move", 2, "tasks", "--top")
        self.assertEqual(self.order("tasks"), [2, 3, 1])
        self.board("move", 2, "tasks")
        self.assertEqual(self.order("tasks"), [3, 1, 2])
        self.assertEqual(len(self.card(2)["history"]), 1, "reordering isn't a move")

    def test_before_a_card_of_another_column_is_refused(self):
        self.board("add", "a")
        self.board("add", "b", "--column", "tasks")
        self.board("move", 1, "review", "--before", 2, ok=False)
        self.assertEqual(self.card()["column"], "ideas")

    def test_sent_back_goes_on_top_of_tasks_with_the_note(self):
        self.board("add", "other", "--column", "tasks")
        self.board("add", "mine", "--column", "review")
        card = self.board("move", 2, "tasks", "--note", "the tests are missing")
        self.assertEqual(card["feedback"], "the tests are missing")
        self.assertEqual(self.order("tasks"), [2, 1])

    def test_the_stuck_reason_goes_away_when_the_card_leaves(self):
        self.board("add", "a")
        self.assertEqual(self.board("move", 1, "stuck", "--note", "no access")["stuck"], "no access")
        self.assertIsNone(self.board("move", 1, "executing")["stuck"])

    def test_project_must_be_a_folder(self):
        self.assertEqual(self.board("add", "a", "--project", "/nope", ok=False)["error"]["code"], "no-folder")
        self.assertEqual(self.board("add", "a", "--project", self.home)["project"], self.home)
        self.assertIsNone(self.board("edit", 1, "--project", "")["project"])

    def test_empty_titles_and_unknown_cards_are_refused(self):
        self.assertEqual(self.board("add", "  ", ok=False)["error"]["code"], "empty")
        self.assertEqual(self.board("show", 9, ok=False)["error"]["code"], "no-card")
        self.assertFalse(os.path.exists(os.path.join(self.boards, "sp1.json")), "nothing was saved")

    def test_description_from_standard_input(self):
        self.assertEqual(self.board("add", "a", "--desc", "-", stdin="- one\n- two\n")["description"], "- one\n- two")

    def test_a_space_id_cannot_leave_the_folder(self):
        for space in ["../x", "duat/sp1", ""]:
            r = self.run_kanban(["board", "--space", space, "--json", "add", "a"])
            self.assertEqual(r.returncode, 1, space)

    def test_agents_are_refused(self):
        self.board("add", "a")
        self.assertIn("the user's", self.agent("board", "--space", "sp1", "move", 1, "done", ok=False))
        self.assertEqual(self.card()["column"], "ideas")


class Links(Case):
    def test_a_session_has_one_unfinished_card(self):
        self.board("add", "a")
        self.board("add", "b", space="sp2")
        self.board("link", 1, "--terminal", "t1")
        error = self.board("link", 1, "--terminal", "t1", space="sp2", ok=False)["error"]
        self.assertEqual((error["code"], error["card"]), ("linked", {"space": "sp1", "id": 1, "title": "a"}))
        self.board("link", 1, "--terminal", "t1", "--take", space="sp2")
        self.assertIsNone(self.card()["session"])
        self.assertIn("\nb\n", self.agent("show"))

    def test_a_session_can_go_on_to_another_card_after_done(self):
        self.linked("done")
        self.board("add", "next")
        self.board("link", 2, "--terminal", "t1")
        self.assertIn("Card #2", self.agent())
        self.assertIsNotNone(self.card(1)["session"], "the done card keeps who did it")

    def test_waiting_lists_review_and_stuck_of_every_board(self):
        self.assertEqual(self.board("waiting"), [])
        for title in ("a", "b", "c"):
            self.board("--name", "One", "add", title)
        self.board("add", "d", space="sp2")
        self.board("move", 1, "stuck", "--note", "needs a key")
        self.board("move", 2, "review")
        self.board("add", "quiet", space="sp3")
        self.board("move", 1, "review", space="sp2")
        found = self.board("waiting")
        self.assertEqual([(b["space"]["id"], [(c["id"], c["column"], c["note"]) for c in b["cards"]]) for b in found],
                         [("sp1", [(2, "review", ""), (1, "stuck", "needs a key")]), ("sp2", [(1, "review", "")])])
        self.assertIn("Stuck  #1 a", self.run_kanban(["board", "waiting"]).stdout)

    def test_the_folder_of_a_session_is_kept_to_resume_it(self):
        self.board("add", "a")
        self.board("link", 1, "--session", A, "--cwd", "/w/api", "--setup", "Opus · High", "--worktree", "card-1")
        self.agent("edit", "--desc", "planned", terminal="t5")
        session = self.card()["session"]
        self.assertEqual((session["terminal"], session["id"], session["cwd"]), ("t5", A, "/w/api"))
        self.assertEqual((session["setup"], session["worktree"]), ("Opus · High", "card-1"))

    def test_a_card_being_planned_tells_how_to_fill_it_in(self):
        self.linked("ideas")
        for column in ("ideas", "tasks"):
            shown = self.agent()
            self.assertIn("kanban edit [--title", shown, column)
            self.assertIn("kanban step add", shown, column)
            self.assertIn("AskUserQuestion", shown, column)
            self.board("move", 1, "tasks")

    def test_linked_by_session_before_the_terminal_is_known(self):
        self.board("add", "a")
        self.board("link", 1, "--session", A)
        self.agent("show", terminal="t7")
        self.assertEqual(self.card()["session"]["terminal"], "t7")

    def test_the_first_command_records_the_session(self):
        self.linked()
        self.agent("show")
        self.assertEqual(self.card()["session"]["id"], A)

    def test_a_session_resumed_in_another_terminal_keeps_its_card(self):
        self.linked()
        self.agent("show")
        self.agent("show", terminal="t5")
        self.assertEqual(self.card()["session"]["terminal"], "t5")

    def test_a_new_conversation_in_the_same_terminal_keeps_the_card(self):
        self.linked()
        self.agent("show")
        self.agent("show", session=B)
        self.assertEqual(self.card()["session"]["id"], B)

    def test_a_session_resumed_in_the_terminal_of_another_card_finds_its_own(self):
        self.board("add", "a")
        self.board("add", "b")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        self.board("link", 2, "--session", B, "--terminal", "t2")
        self.assertIn("Card #1", self.agent(session=A, terminal="t2"))
        self.assertEqual(self.card(2)["session"]["terminal"], None)
        self.assertIn("Card #2", self.agent(session=B, terminal="t3"))

    def test_other_sessions_have_no_card(self):
        self.linked()
        self.assertIn("has no card", self.agent(terminal="t9", session=B, ok=False))
        self.board("unlink", 1)
        self.assertIn("has no card", self.agent(ok=False))


class AgentSide(Case):
    def test_it_sees_only_its_card(self):
        self.linked()
        self.board("add", "secret other card")
        out = self.agent()
        self.assertIn("Card #1 · Executing\nKanban mod", out)
        self.assertNotIn("secret", out)

    def test_the_whole_way_to_review(self):
        self.linked("ideas")
        self.assertIn("Don't start the work", self.agent())
        self.assertIn("in Tasks", self.agent("agree", "the user said go"))
        self.assertIn("in Executing", self.agent("start"))
        self.assertIn("in Stuck", self.agent("stuck", "no", "access"))
        self.assertEqual(self.card()["stuck"], "no access")
        self.agent("start")
        self.assertIn("in Review", self.agent("review", "done, see main.js"))
        card = self.card()
        self.assertEqual((card["result"], card["stuck"]), ("done, see main.js", None))
        self.assertEqual({h["by"] for h in card["history"][1:]}, {"agent"})
        self.assertEqual(card["history"][1]["note"], "the user said go")

    def test_it_is_not_told_how_to_move_the_card(self):
        self.linked("ideas")
        for column in kanban.COLUMNS:
            self.board("move", 1, column)
            self.assertNotRegex(self.agent(), r"kanban (agree|start|stuck|review|idea)")

    def test_moves_that_are_not_an_agents(self):
        for i, (column, command) in enumerate([("ideas", ["start"]), ("ideas", ["review", "x"]), ("tasks", ["review", "x"]),
                                ("tasks", ["agree"]), ("stuck", ["review", "x"]), ("review", ["agree"]),
                                ("executing", ["done"]), ("review", ["done"])]):
            with self.subTest(column=column, command=command[0]):
                space, terminal = f"sp{i}", f"t{i}"
                self.board("add", "a", "--column", column, space=space)
                self.board("link", 1, "--terminal", terminal, space=space)
                self.agent(*command, terminal=terminal, session=f"session-{i}", ok=False)
                self.assertEqual(self.card(space=space)["column"], column)

    def test_a_done_card_is_closed(self):
        self.linked("done")
        self.assertIn("accepted", self.agent("show"))
        for command in (["start"], ["edit", "--title", "x"], ["step", "add", "x"]):
            self.assertIn("is Done", self.agent(*command, ok=False))

    def test_review_needs_a_result_and_warns_about_open_steps(self):
        self.linked()
        self.agent("step", "add", "one", "two")
        self.agent("step", "done", 1)
        self.assertIn("the result is empty", self.agent("review", " ", ok=False))
        self.assertIn("still open: 2", self.agent("review", "-", stdin="long\nresult\n"))
        self.assertEqual(self.card()["result"], "long\nresult")

    def test_the_users_note_is_shown_until_the_next_review(self):
        self.linked()
        self.agent("review", "first try")
        self.board("move", 1, "tasks", "--note", "add tests")
        self.board("move", 1, "executing")
        self.assertIn("sent it back: add tests", self.agent())
        self.assertNotIn("add tests", self.agent("review", "second try"))
        self.assertIsNone(self.card()["feedback"])

    def test_steps(self):
        self.linked()
        self.agent("step", "add", "same", "same", "last")
        self.agent("step", "done", 2, 3)
        self.agent("step", "undo", 3)
        self.agent("step", "edit", 3, "really last")
        self.agent("step", "rm", 2)
        self.assertEqual(self.card()["checklist"],
                         [{"text": "same", "done": False}, {"text": "really last", "done": False}])
        self.assertIn("no step 9", self.agent("step", "done", 1, 9, ok=False))
        self.assertFalse(self.card()["checklist"][0]["done"], "a refused command changes nothing")

    def test_an_idea_goes_to_the_same_board(self):
        self.linked()
        self.board("edit", 1, "--project", self.home)
        self.assertIn("Filed #2 in Ideas", self.agent("idea", "Bug elsewhere", "details"))
        idea = self.card(2)
        self.assertEqual((idea["column"], idea["createdBy"], idea["fromCard"], idea["project"], idea["session"]),
                         ("ideas", "agent", 1, self.home, None))
        self.assertEqual(idea["fromSession"], A)
        self.assertIn(f"From: card #1, session {A}", kanban.render(idea))

    def test_an_idea_from_another_session(self):
        self.linked()
        self.agent("idea", "x", "--session", B)
        self.assertEqual(self.card(2)["fromSession"], B)
        self.assertIn("not the id of a Claude session", self.agent("idea", "y", "--session", "../x", ok=False))
        self.assertEqual(len(self.board("ls")["cards"]), 2)

    def test_the_users_cards_and_old_ones_come_from_nowhere(self):
        card = self.board("add", "a")
        self.assertIsNone(card["fromSession"])
        del card["fromSession"], card["fromCard"]
        self.assertNotIn("From:", kanban.render(card))


class WithoutACard(Case):
    """A session that no card is linked to files ideas on the board of its terminal's space."""

    def setUp(self):
        super().setUp()
        spaces = {"t1": "sp1", "t9": "sp9"}
        for name, fake in (("hc", lambda command, terminal, **_: {"labels": {"herdr.space": spaces[terminal]}} if terminal in spaces else {}),
                           ("project_here", lambda: self.home)):
            patch = mock.patch.object(kanban, name, fake)
            patch.start()
            self.addCleanup(patch.stop)

    def test_it_files_in_its_space(self):
        self.board("add", "someone's", "--column", "executing", space="sp9")
        self.assertIn("Filed #2 in Ideas: Later", self.agent("idea", "Later", "why", terminal="t9"))
        card = self.card(2, space="sp9")
        self.assertEqual((card["column"], card["fromCard"], card["fromSession"], card["project"], card["description"]),
                         ("ideas", None, A, self.home, "why"))
        self.assertIsNone(self.card(1, space="sp9")["session"])
        self.assertIn("this session has no card", self.agent(terminal="t9", ok=False))

    def test_the_board_of_its_card_comes_first(self):
        self.board("add", "mine", space="sp2")
        self.board("link", 1, "--terminal", "t9", space="sp2")
        self.agent("idea", "x", terminal="t9")
        self.assertEqual(self.order("ideas", space="sp2"), [1, 2])
        self.assertEqual(self.order("ideas", space="sp9"), [])

    def test_without_a_space_it_is_refused(self):
        for command in (["idea", "x"], ["ideas"]):
            self.assertIn("in no Herdr space", self.agent(*command, terminal="t5", ok=False))
        self.assertFalse(os.path.exists(self.boards) and os.listdir(self.boards))

    def test_the_titles_to_check_for_duplicates(self):
        self.assertIn("no open cards", self.agent("ideas"))
        self.board("add", "by the user", "--desc", "not shown")
        self.board("add", "planned", "--column", "tasks")
        self.board("add", "old", "--column", "done")
        self.agent("idea", "of this one")
        self.agent("idea", "finished")
        self.board("move", 5, "done")
        self.agent("idea", "of another", session=B)
        self.assertEqual(self.agent("ideas").splitlines(), [
            "#1 by the user · Ideas",
            "#4 of this one · Ideas · from this session",
            f"#6 of another · Ideas · from session {B}",
            "#2 planned · Tasks",
            "#5 finished · Done · from this session"])


class ProjectHere(Case):
    def test_a_worktree_or_folder_of_a_repository_is_its_main_checkout(self):
        repo, tree = os.path.join(self.home, "repo"), os.path.join(self.home, "tree")
        git = ["git", "-c", "user.name=t", "-c", "user.email=t@t"]
        subprocess.run([*git, "init", "-q", repo], check=True)
        subprocess.run([*git, "-C", repo, "commit", "-q", "--allow-empty", "-m", "x"], check=True)
        subprocess.run([*git, "-C", repo, "worktree", "add", "-q", tree], check=True, capture_output=True)
        os.mkdir(os.path.join(repo, "sub"))
        for here, project in ((tree, repo), (os.path.join(repo, "sub"), repo), (self.home, self.home)):
            with mock.patch.object(os, "getcwd", lambda here=here: here):
                self.assertEqual(os.path.realpath(kanban.project_here()), os.path.realpath(project))


class SessionText(Case):
    def write(self, *rows, session=A):
        folder = os.path.join(self.home, ".claude", "projects", "-w")
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, session + ".jsonl"), "w", encoding="utf-8") as f:
            f.writelines((row if isinstance(row, str) else json.dumps(row)) + "\n" for row in rows)

    @staticmethod
    def row(who, *content, **extra):
        return {"type": who, "message": {"content": content[0] if isinstance(content[0], str) else list(content)}, **extra}

    def test_what_was_said_and_not_what_tools_answered(self):
        row = self.row
        question = {"questions": [{"question": "Add a cache?", "options": [{"label": "Later", "description": "not in this change"}]}]}
        self.write(
            {"type": "mode"},
            row("user", "fix it<system-reminder>\nhidden\n</system-reminder>"),
            row("assistant", {"type": "thinking", "thinking": "hidden"}, {"type": "text", "text": "On it."},
                {"type": "tool_use", "id": "1", "name": "Edit", "input": {"file_path": "/w/a.py", "new_string": "hidden"}}),
            row("user", {"type": "tool_result", "tool_use_id": "1", "content": "hidden"}),
            row("assistant", {"type": "tool_use", "id": "2", "name": "AskUserQuestion", "input": question}),
            row("user", {"type": "tool_result", "tool_use_id": "2", "content": [{"type": "text", "text": '"Add a cache?"="Later"'}]}),
            {"type": "attachment", "attachment": {"type": "queued_command", "prompt": "and hurry"}},
            row("user", "<command-name>/idea</command-name>\n<command-args>the cache</command-args>"),
            row("user", "<task-notification><status>completed</status><result>Filed #3: Cache</result></task-notification>"),
            row("user", "hidden", isMeta=True), row("user", "hidden", isCompactSummary=True), row("user", "hidden", isSidechain=True),
            '{"type": "user", "mess')
        self.assertEqual(self.agent("session-text"), "\n".join([
            "Page 1 of 1", "", "User: fix it", "Claude: On it.", "Claude: [Edit] /w/a.py",
            "Claude: Asks: Add a cache?", "  - Later: not in this change", 'Answer: "Add a cache?"="Later"',
            "User: and hurry", "User: /idea the cache", "Background: Filed #3: Cache", ""]))

    def test_the_newest_page_comes_first(self):
        self.write(*(self.row("user", f"message {i} " + "x" * 1000) for i in range(60)))
        first, last = self.agent("session-text"), self.agent("session-text", 3)
        self.assertIn("Page 1 of 3; `kanban session-text 2` has", first)
        self.assertLess(first.index("message 58 "), first.index("message 59 "))
        self.assertIn("message 0 ", last)
        self.assertLess(len(first), 26000)
        everything = first + self.agent("session-text", 2) + last
        self.assertTrue(all(everything.count(f"message {i} ") == 1 for i in range(60)))
        self.assertIn("no page 4", self.agent("session-text", 4, ok=False))

    def test_a_session_that_is_not_here(self):
        self.assertIn("isn't on this machine", self.agent("session-text", ok=False))
        self.assertIn("not the id", self.agent("session-text", "--session", "*", ok=False))


def ask(question, answer=None):
    """The question dialog, as Claude Code 2.1.355 reports it: opened, or answered."""
    questions = {"questions": [{"question": question, "header": "Plan", "options": [], "multiSelect": False}]}
    if answer is None:
        return {"hook_event_name": "PreToolUse", "tool_name": "AskUserQuestion", "tool_input": questions}
    answers = {**questions, "answers": {question: answer}}
    return {"hook_event_name": "PostToolUse", "tool_name": "AskUserQuestion", "tool_input": answers, "tool_response": answers}


def stop(said="All done, see main.js", **more):
    return {"hook_event_name": "Stop", "last_assistant_message": said, "background_tasks": [], "session_crons": [], **more}


PROMPT = {"hook_event_name": "UserPromptSubmit", "prompt": "go on"}
PERMISSION = {"hook_event_name": "Notification", "notification_type": "permission_prompt", "message": "Claude needs your permission"}
TOOL = {"hook_event_name": "PostToolUse", "tool_name": "Bash", "tool_input": {}, "tool_response": {}}
FAILED = {**TOOL, "hook_event_name": "PostToolUseFailure"}
ERROR = {"hook_event_name": "StopFailure", "error": "server_error", "last_assistant_message": "API Error: 500"}
ESC = {"hook_event_name": "Interrupt", "reason": "stop"}
AGREED = ask("Do you agree with this plan?", "I agree")


class Hook(Case):
    def hook(self, event, terminal="t1", session=A, **env):
        r = self.run_kanban(["hook"], json.dumps({"session_id": session, **event}),
                            CLAUDECODE="1", HC_TERMINAL_ID=terminal, **env)
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "", ""), "the session never notices it")
        self.assertFalse(os.path.exists(os.path.join(self.boards, ".hook-error")))
        return self.card()["column"]

    def put(self, column):
        self.linked(column)
        self.board("link", 1, "--terminal", "t1", "--session", A)

    def steps(self, *done):
        self.board("step", 1, "add", *(f"step {i}" for i in range(len(done))))
        for i, d in enumerate(done, 1):
            if d:
                self.board("step", 1, "done", i)

    def test_only_the_agreement_moves_an_idea(self):
        self.put("ideas")
        for event in (ask("Tea?"), ask("Tea?", "I agree"), ask("Do you agree with this plan?"), PERMISSION, TOOL, PROMPT, stop(), ERROR,
                      ask("Do you agree with this plan?", "Not yet"), ask("Do you agree with this plan?", "I agree, but later")):
            self.assertEqual(self.hook(event), "ideas", event)
        self.assertEqual(self.hook(AGREED), "tasks")
        self.assertEqual(self.card()["history"][-1]["by"], "hook")

    def test_only_the_user_takes_a_card_out_of_tasks_review_and_done(self):
        self.put("tasks")
        for column in ("tasks", "review", "done"):
            self.board("move", 1, column)
            for event in (AGREED, ask("Tea?"), PERMISSION, TOOL, PROMPT, stop(), ERROR):
                self.assertEqual(self.hook(event), column, event)

    def test_a_question_is_stuck_until_it_is_answered(self):
        self.put("executing")
        self.assertEqual(self.hook(ask("Which port?")), "stuck")
        self.assertEqual(self.card()["stuck"], "Which port?")
        self.assertEqual(self.hook({**TOOL, "agent_id": "helper"}), "stuck", "a subagent in the background goes on")
        self.assertEqual(self.hook(ask("Which port?", "80")), "executing")
        self.assertIsNone(self.card()["stuck"])

    def test_a_permission_prompt_is_stuck_until_the_tool_ran(self):
        self.put("executing")
        fake = os.path.join(self.home, "hc")
        with open(fake, "w", encoding="utf-8") as f:
            f.write('#!/bin/sh\necho \'{"status": {"kind": "permission", "msg": "approve Write: /a.txt"}}\'\n')
        os.chmod(fake, 0o755)
        self.assertEqual(self.hook(PERMISSION, PATH=f"{self.home}:/usr/bin:/bin"), "stuck")
        self.assertEqual(self.card()["stuck"], "Needs your permission: approve Write: /a.txt")
        self.assertEqual(self.hook(TOOL), "executing")
        for ran in (FAILED, {**TOOL, "agent_id": "helper"}):
            self.assertEqual(self.hook(PERMISSION), "stuck")
            self.assertEqual(self.card()["stuck"], "Needs your permission", "without herdr-core")
            self.assertEqual(self.hook(ran), "executing")

    def test_a_stop_with_every_step_ticked_or_no_steps_is_finished(self):
        self.put("executing")
        self.assertEqual(self.hook(stop()), "review")
        self.assertEqual(self.card()["result"], "All done, see main.js")
        self.board("move", 1, "executing")
        self.steps(True, True)
        self.assertEqual(self.hook(stop("")), "review")

    def test_a_stop_with_open_steps_is_stuck_until_the_user_writes(self):
        self.put("executing")
        self.steps(True, False)
        self.assertEqual(self.hook(stop("Which port do you want?")), "stuck")
        self.assertEqual(self.card()["stuck"], "Which port do you want?")
        self.assertEqual(self.hook(PROMPT), "executing")
        self.board("step", 1, "done", 2)
        self.assertEqual(self.hook(stop()), "review")

    def test_work_in_the_background_and_esc_are_not_the_end(self):
        self.put("executing")
        for event in (stop(background_tasks=[{"id": "b1", "status": "running"}]), stop(session_crons=[{"id": "c1"}]), ESC, TOOL, PROMPT):
            self.assertEqual(self.hook(event), "executing", event)

    def test_an_error_is_stuck(self):
        self.put("executing")
        self.assertEqual(self.hook(ERROR), "stuck")
        self.assertEqual(self.card()["stuck"], "API Error: 500")
        self.assertEqual(self.hook(PROMPT), "executing")

    def test_a_denied_permission_stays_stuck_and_a_later_stop_counts(self):
        self.put("executing")
        self.hook(PERMISSION)
        self.assertEqual(self.hook({**ESC, "reason": "permission_denied"}), "stuck")
        self.assertEqual(self.hook(stop()), "review", "it went on without that tool")

    def test_a_card_the_user_put_in_stuck_waits_for_the_user(self):
        self.put("executing")
        self.board("move", 1, "stuck", "--note", "wait for Dana")
        for event in (TOOL, stop(), ERROR):
            self.assertEqual(self.hook(event), "stuck", event)
        self.assertEqual(self.card()["stuck"], "wait for Dana")
        self.assertEqual(self.hook(PROMPT), "executing")

    def test_other_sessions_do_not_move_the_card(self):
        self.put("executing")
        self.assertEqual(self.hook(stop(), terminal="t9", session=B), "executing")
        self.assertEqual(self.hook(stop(), session=B), "executing", "a `claude -p` that the session runs has its terminal")

    def test_a_linked_terminal_is_taken_by_its_session(self):
        self.linked()
        self.assertEqual(self.hook(stop()), "review")
        self.assertEqual(self.card()["session"]["id"], A)

    def test_the_card_stays_with_the_terminal_after_clear(self):
        self.put("executing")
        self.hook({"hook_event_name": "SessionStart", "source": "startup"}, session=B)
        self.assertEqual(self.card()["session"]["id"], A)
        self.hook({"hook_event_name": "SessionStart", "source": "clear"}, session=B)
        self.assertEqual(self.hook(stop(), session=B), "review")

    def test_what_moves_nothing_writes_nothing(self):
        self.put("executing")
        path = os.path.join(self.boards, "sp1.json")
        before = os.stat(path).st_mtime_ns
        self.hook(TOOL)
        self.hook(PROMPT)
        self.assertEqual(os.stat(path).st_mtime_ns, before)

    def test_a_problem_goes_to_a_file_not_to_the_session(self):
        self.put("executing")
        r = self.run_kanban(["hook"], "not json", HC_TERMINAL_ID="t1")
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "", ""))
        with open(os.path.join(self.boards, ".hook-error"), encoding="utf-8") as f:
            self.assertIn("JSONDecodeError", f.read())


class Storage(Case):
    def test_simultaneous_writes_all_land(self):
        self.linked()
        jobs = [subprocess.Popen([sys.executable, "-I", SCRIPT, "board", "--space", "sp1", "add", f"card {i}"],
                                 env=self.env(), stdout=subprocess.DEVNULL) for i in range(15)]
        jobs += [subprocess.Popen([sys.executable, "-I", SCRIPT, "step", "add", f"step {i}"],
                                  env=self.env(HC_TERMINAL_ID="t1"), stdout=subprocess.DEVNULL) for i in range(15)]
        self.assertEqual([j.wait(60) for j in jobs], [0] * 30)
        cards = self.board("ls")["cards"]
        self.assertEqual(sorted(c["id"] for c in cards), list(range(1, 17)))
        self.assertEqual(len(self.card()["checklist"]), 15)
        self.assertEqual([n for n in os.listdir(self.boards) if n.startswith(".tmp")], [])

    def test_a_broken_board_is_left_alone(self):
        self.linked()
        path = os.path.join(self.boards, "sp2.json")
        for text in ["{ not json", "[]", '{"version": 99, "cards": []}']:
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
            self.board("add", "a", space="sp2", ok=False)
            with open(path, encoding="utf-8") as f:
                self.assertEqual(f.read(), text)
            self.assertIn("Card #1", self.agent(), "other boards still work")

    def test_looking_does_not_write(self):
        self.linked()
        self.agent("show")
        path = os.path.join(self.boards, "sp1.json")
        before = os.stat(path).st_mtime_ns
        self.agent("show")
        self.board("ls")
        self.assertEqual(os.stat(path).st_mtime_ns, before)


class CommandLine(Case):
    def test_help(self):
        r = subprocess.run([sys.executable, "-I", SCRIPT, "--help"], env=self.env(), capture_output=True, text=True,
                           timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("kanban step add TEXT", r.stdout)
        self.assertEqual(self.run_kanban(["board", "--help"]).returncode, 0)

    def test_the_users_text_output(self):
        self.board("add", "Kanban mod")
        self.board("step", 1, "add", "storage")
        r = self.run_kanban(["board", "--space", "sp1"])
        self.assertIn("Ideas (1)\n  #1 Kanban mod  0/1\nTasks (0)", r.stdout)

    def test_the_space_of_the_terminal(self):
        fake = os.path.join(self.home, "hc")
        with open(fake, "w", encoding="utf-8") as f:
            f.write('#!/bin/sh\n[ "$2" = t4 ] && echo \'{"labels": {"herdr.space": "sp9"}}\'\n')
        os.chmod(fake, 0o755)
        path = f"{self.home}:/usr/bin:/bin"
        self.assertEqual(self.run_kanban(["board", "add", "a"], HC_TERMINAL_ID="t4", PATH=path).returncode, 0)
        self.assertEqual(self.order("ideas", space="sp9"), [1])
        r = self.run_kanban(["board"], PATH=path)
        self.assertEqual((r.returncode, "--space" in r.stderr), (1, True))


if __name__ == "__main__":
    unittest.main()
