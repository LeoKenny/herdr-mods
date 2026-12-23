"""Cards that wait for others: what they depend on, the queue, starting by themselves, and catching up.
herdr-core is a stand-in that notes what it is asked; git repositories are real ones in a temporary folder.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import os
import subprocess
import threading
from unittest import mock

from test_accept import GIT_ENV, git, has_ref
from test_kanban import A, B, Case, kanban

SETUP = '{"model": "haiku", "effort": "low", "mode": ""}'
STOP = {"hook_event_name": "Stop", "last_assistant_message": "finished"}


class Needs(Case):
    def setUp(self):
        super().setUp()
        self.launches, self.runs, self.sent = [], [], []
        self.state, self.fails, self.front = "working", None, ["claude"]
        for name, fake in (("start_launch", self.launches.append), ("hc", self.hc), ("hc_do", self.hc_do),
                           ("last_words", lambda t: "bash: claude: command not found"), ("adopt_children", lambda *a: None)):
            patch = mock.patch.object(kanban, name, fake)
            patch.start()
            self.addCleanup(patch.stop)
        self.plain = os.path.join(self.home, "plain")
        os.mkdir(self.plain)

    def env(self, **extra):
        return super().env(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, **extra)

    def hc(self, command, terminal=None, *_, timeout=0):
        return {"state": "live", "pid": 1, "foreground": {"argv": self.front}, "status": {"state": self.state} if self.state else None}

    def hc_do(self, command, *args, timeout=0):
        if self.fails:
            raise kanban.Refused("no-core", self.fails)
        (self.runs if command == "run" else self.sent).append(args)
        return {"address": f"t{50 + len(self.runs)}"}

    def launch(self):
        """What the detached process does, when a change asked for it."""
        asked, self.launches[:] = bool(self.launches), []
        if asked:
            with mock.patch.dict(os.environ, self.env(), clear=True):
                kanban.launch(kanban.Store(self.boards, launches=False), "sp1")
        return asked

    def cards(self, *columns, project=None):
        for i, column in enumerate(columns, 1):
            self.board("add", f"card {i}", "--column", column, *(["--project", project] if project else []))

    def needs(self, card_id, *others, review=False, ok=True):
        return self.board("needs", card_id, "add", *others, *(["--review"] if review else []), ok=ok)

    def need(self, card_id, i=0):
        return self.card(card_id)["needs"][i]

    def queue(self, card_id, *more):
        return self.board("move", card_id, "executing", "--setup", SETUP, *more)

    def queued(self, card_id):
        return bool(self.card(card_id)["queued"])

    def hook(self, event, session=A, terminal="t1"):
        r = self.run_kanban(["hook"], json.dumps({"session_id": session, **event}), CLAUDECODE="1", HC_TERMINAL_ID=terminal)
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "", ""))
        self.assertFalse(os.path.exists(os.path.join(self.boards, ".hook-error")))


class Dependencies(Needs):
    def test_waiting_for_done_after_it_was_built_on_in_review_isnt_sent_back(self):
        project = os.path.join(self.home, "repo")
        subprocess.run(["git", "init", "-q", "-b", "main", project], check=True, env=GIT_ENV)
        git(project, "commit", "-q", "--allow-empty", "-m", "first")
        git(project, "branch", "feat")
        self.cards("review", "tasks", project=project)
        self.board("edit", 1, "--branch", "feat", "--target", "main")
        self.needs(2, 1, review=True)
        self.board("move", 2, "executing")
        self.assertTrue(self.need(2)["base"])
        self.needs(2, 1)
        self.assertEqual((self.need(2)["when"], self.need(2)["back"]), ("done", False))
        self.board("move", 1, "tasks")
        self.assertTrue(self.need(2)["back"])

    def test_done_is_the_default_and_it_can_change(self):
        self.cards("tasks", "tasks", "tasks")
        self.needs(3, 1, 2)
        self.assertEqual([(n["id"], n["when"]) for n in self.card(3)["needs"]], [(1, "done"), (2, "done")])
        self.needs(3, 1, review=True)
        self.assertEqual([(n["id"], n["when"]) for n in self.card(3)["needs"]], [(1, "review"), (2, "done")])
        self.board("needs", 3, "rm", 1)
        self.assertEqual([n["id"] for n in self.card(3)["needs"]], [2])

    def test_circles_and_cards_that_arent_there_are_refused(self):
        self.cards("tasks", "tasks", "tasks")
        self.needs(2, 1)
        self.needs(3, 2)
        self.assertEqual(self.needs(1, 1, ok=False)["error"]["code"], "circle")
        error = self.needs(1, 3, ok=False)["error"]
        self.assertEqual(error["code"], "circle")
        self.assertIn("#1 -> #3 -> #2 -> #1", error["message"])
        self.assertEqual(self.needs(1, 9, ok=False)["error"]["code"], "no-card")
        self.assertEqual(self.board("needs", 1, "rm", 2, ok=False)["error"]["code"], "no-need")
        self.assertEqual(self.card(1)["needs"], [])

    def test_the_cards_session_sets_them_on_its_own_card(self):
        self.cards("tasks", "tasks")
        self.board("link", 2, "--terminal", "t1", "--session", A)
        self.assertIn("#1 card 1 · Tasks · Review is enough", self.agent("needs", "add", 1, "--review"))
        self.assertIn("#1 card 1", self.agent("needs"))
        self.assertIn("Depends on:", self.agent())
        self.agent("needs", "rm", 1)
        self.assertEqual(self.card(2)["needs"], [])

    def test_a_helper_and_a_finished_card_cant(self):
        self.cards("tasks", "tasks", "done")
        self.board("link", 2, "--session", B)
        self.board("link", 2, "--terminal", "t1", "--session", A, "--helper")
        self.agent("needs", "add", 1, ok=False)
        self.assertEqual(self.needs(3, 1, ok=False)["error"]["code"], "done")

    def test_an_old_card_without_the_fields_still_works(self):
        self.cards("review", "tasks")
        path = os.path.join(self.boards, "sp1.json")
        with open(path, encoding="utf-8") as f:
            board = json.load(f)
        for card in board["cards"]:
            del card["needs"], card["queued"]
        with open(path, "w", encoding="utf-8") as f:
            json.dump(board, f)
        self.board("move", 2, "executing")
        self.assertFalse(self.queued(2))
        self.assertEqual(self.board("accept", 1)["column"], "done")


class Queue(Needs):
    def test_too_early_is_queued_and_starts_once_when_the_other_is_done(self):
        self.cards("executing", "tasks", project=self.plain)
        self.board("link", 1, "--terminal", "t1", "--session", A)
        self.needs(2, 1)
        self.queue(2)
        self.assertTrue(self.queued(2))
        self.assertIn("waits for #1", self.run_kanban(["board", "--space", "sp1", "ls"]).stdout)
        self.hook(STOP)
        self.assertEqual(self.card(1)["column"], "review")
        self.assertFalse(self.launch(), "Review isn't enough")
        self.board("accept", 1)
        self.assertTrue(self.launch())
        card = self.card(2)
        self.assertEqual((card["column"], card["queued"], len(self.runs)), ("executing", None, 1))
        self.assertEqual((card["session"]["terminal"], card["session"]["started"], card["session"]["setup"]), ("t51", True, "Haiku · Low"))
        self.board("edit", 1, "--title", "again")
        self.assertFalse(self.launch())
        self.assertEqual(len(self.runs), 1)

    def test_how_it_starts(self):
        self.cards("review", "tasks", project=self.plain)
        self.needs(2, 1)
        self.queue(2)
        self.board("accept", 1)
        self.launch()
        run = [str(x) for x in self.runs[0]]
        for want in ("--no-parent", "--keep", "herdr.space=sp1", "--model=haiku", "--effort=low", self.card(2)["session"]["id"]):
            self.assertIn(want, run)
        self.assertRegex(" ".join(run), r"herdr\.tab=tb[0-9a-f]{32}")
        self.assertFalse([x for x in run if x.startswith(("--permission-mode", "--worktree"))])
        self.assertTrue(run[-1].startswith("Do card #2 of my Kanban board"))

    def test_review_is_enough(self):
        self.cards("executing", "tasks", project=self.plain)
        self.board("link", 1, "--terminal", "t1", "--session", A)
        self.needs(2, 1, review=True)
        self.queue(2)
        self.hook(STOP)
        self.assertTrue(self.launch())
        self.assertEqual(len(self.runs), 1)

    def test_all_of_them_have_to_be_finished_and_several_start_together(self):
        self.cards("review", "review", "tasks", "tasks", project=None)
        self.needs(3, 1, 2)
        self.needs(4, 2)
        for i in (3, 4):
            self.board("edit", i, "--project", os.path.join(self.home, "plain" if i == 3 else "app"))
            self.queue(i)
        self.board("accept", 1)
        self.assertFalse(self.launch())
        self.board("accept", 2)
        self.launch()
        self.assertEqual((self.queued(3), self.queued(4), len(self.runs)), (False, False, 2))

    def test_a_deleted_card_or_a_removed_dependency_frees_it(self):
        self.cards("tasks", "tasks", "tasks", project=self.plain)
        self.needs(2, 1)
        self.needs(3, 1)
        self.queue(2)
        self.board("rm", 1)
        self.assertEqual((self.card(2)["needs"], self.card(3)["needs"]), ([], []))
        self.assertTrue(self.launch())
        self.assertEqual(len(self.runs), 1)

    def test_back_to_tasks_leaves_the_queue_and_never_counted_as_started(self):
        self.cards("executing", "tasks", project=self.plain)
        self.needs(2, 1)
        self.queue(2)
        self.board("move", 2, "tasks")
        card = self.card(2)
        self.assertIsNone(card["queued"])
        self.assertFalse(kanban.worked_before(card))
        self.board("move", 1, "done")
        self.assertFalse(self.launch())
        self.queue(2)
        self.assertFalse(self.queued(2), "nothing to wait for: the board starts it")

    def test_start_now(self):
        self.cards("executing", "tasks", project=self.plain)
        self.needs(2, 1)
        self.assertEqual(self.board("now", 2, ok=False)["error"]["code"], "not-queued")
        self.queue(2)
        self.assertEqual(self.board("start", 2, ok=False)["error"]["code"], "queued")
        self.board("start", 2, "--now")
        self.assertTrue(self.launch())
        self.assertEqual((len(self.runs), self.need(2)["met"]), (1, True))
        self.board("move", 2, "stuck")
        self.board("move", 2, "executing")
        self.assertFalse(self.queued(2), "it started without #1, so it doesn't wait for it later")

    def test_moves_that_dont_queue(self):
        self.cards("tasks", "tasks", "tasks", project=self.plain)
        self.needs(2, 1)
        self.needs(3, 1)
        self.queue(2, "--no-start")
        self.queue(3, "--now")
        self.assertEqual((self.queued(2), self.queued(3)), (False, False))
        self.board("move", 1, "executing", "--queue")
        self.assertTrue(self.queued(1), "the board thought it had to wait")

    def test_without_git_it_waits_for_the_folder(self):
        self.cards("review", "tasks", "executing", project=self.plain)
        self.board("link", 3, "--session", B)
        self.needs(2, 1)
        self.queue(2)
        self.board("accept", 1)
        self.assertFalse(self.launch())
        self.assertIn("waits for the folder, where #3", self.run_kanban(["board", "--space", "sp1", "ls"]).stdout)
        self.board("move", 3, "stuck", "--note", "asks something")
        self.assertFalse(self.launch(), "its session still works in there")
        self.board("move", 3, "review")
        self.assertTrue(self.launch())
        self.assertFalse(self.queued(2))

    def test_a_failed_start_goes_to_stuck_and_doesnt_count(self):
        self.cards("review", "tasks", project=self.plain)
        self.board("link", 2, "--session", B)
        self.needs(2, 1)
        self.queue(2)
        self.fails = "no terminal could be made"
        self.board("accept", 1)
        self.launch()
        card = self.card(2)
        self.assertEqual((card["column"], card["queued"], card["session"]["id"]), ("stuck", None, B))
        self.assertIn("no terminal could be made", card["stuck"])
        self.assertFalse(kanban.worked_before(card))

    def test_claude_that_doesnt_come_up(self):
        self.cards("review", "tasks", "tasks", project=self.plain)
        self.needs(2, 1)
        self.queue(2)
        self.state, self.front = None, ["/bin/bash", "-i"]
        self.board("accept", 1)
        self.launch()
        self.assertIn("command not found", self.card(2)["stuck"])
        self.assertIsNone(self.card(2)["session"])
        self.state = "blocked"
        self.needs(3, 2)
        self.queue(3)
        self.board("move", 2, "done")
        self.launch()
        card = self.card(3)
        self.assertEqual((card["column"], card["session"]["terminal"]), ("stuck", "t52"))
        self.hook({"hook_event_name": "UserPromptSubmit"}, card["session"]["id"], "t52")
        self.assertEqual(self.card(3)["column"], "executing", "it goes on once the question is answered")

    def test_a_start_that_was_cut_off(self):
        self.cards("review", "tasks", project=self.plain)
        self.needs(2, 1)
        self.queue(2)
        path = os.path.join(self.boards, "sp1.json")
        with open(path, encoding="utf-8") as f:
            board = json.load(f)
        board["cards"][1]["queued"]["starting"] = "2020-01-01T00:00:00.000Z"
        with open(path, "w", encoding="utf-8") as f:
            json.dump(board, f)
        self.board("edit", 1, "--title", "x")
        self.launch()
        self.assertIn("cut off", self.card(2)["stuck"])

    def test_the_planning_session_doesnt_move_a_queued_card(self):
        self.cards("executing", "tasks", project=self.plain)
        self.board("link", 2, "--terminal", "t1", "--session", A)
        self.needs(2, 1)
        self.queue(2)
        self.hook(STOP)
        self.hook({"hook_event_name": "UserPromptSubmit"})
        self.assertEqual((self.card(2)["column"], self.queued(2)), ("executing", True))
        self.assertIn("starts by itself", self.agent())
        self.agent("review", "all done", ok=False)

    def test_work_that_goes_on_uses_its_session(self):
        self.cards("executing", "executing", project=self.plain)
        self.board("link", 2, "--terminal", "t1", "--session", A)
        self.board("move", 2, "tasks")
        self.needs(2, 1)
        self.queue(2)
        self.assertTrue(self.queued(2))
        self.state = "idle"
        self.board("move", 1, "done")
        self.launch()
        self.assertEqual((len(self.runs), len(self.sent)), (0, 1))
        self.assertEqual(self.sent[0][:3], ("--if", "idle", "t1"))
        self.assertTrue(self.sent[0][3].startswith("Go on with card #2"))
        self.assertEqual(self.card(2)["session"]["id"], A)

    def test_two_processes_start_it_once(self):
        self.cards("review", "tasks", "tasks", project=self.plain)
        for i in (2, 3):
            self.needs(i, 1)
            self.board("edit", i, "--project", os.path.join(self.home, "app" if i == 2 else "plain"))
            self.queue(i)
        self.board("accept", 1)
        with mock.patch.dict(os.environ, self.env(), clear=True):
            both = [threading.Thread(target=kanban.launch, args=(kanban.Store(self.boards, launches=False), "sp1")) for _ in range(2)]
            for t in both:
                t.start()
            for t in both:
                t.join()
        self.assertEqual(sorted(run[-1][:10] for run in self.runs), ["Do card #2", "Do card #3"])

    def test_the_settings_of_this_machine_are_the_default(self):
        os.makedirs(os.path.join(self.home, "app"))
        with open(os.path.join(self.home, "app", "shared.json"), "w", encoding="utf-8") as f:
            json.dump({"kanban.setup": {"work": {"model": "opus", "effort": "", "mode": "auto"}}}, f)
        self.cards("tasks", "tasks")
        self.needs(2, 1)
        self.board("move", 2, "executing")
        self.assertEqual(self.card(2)["queued"]["setup"], {"model": "task", "effort": "task", "mode": "auto"}, "a choice from before By task")
        with open(os.path.join(self.home, "app", "shared.json"), "w", encoding="utf-8") as f:
            json.dump({"kanban.setup": {"byTask": True, "work": {"model": "opus", "effort": "", "mode": "auto"}}}, f)
        self.board("move", 2, "tasks")
        self.board("move", 2, "executing")
        self.assertEqual(self.card(2)["queued"]["setup"], {"model": "opus", "mode": "auto"})

    def test_setup_text_and_back(self):
        for setup in ({}, {"model": "opus", "effort": "xhigh", "mode": "acceptEdits"}, {"effort": "max", "mode": "manual"}):
            self.assertEqual(kanban.setup_of({"setup": kanban.setup_text(setup)}), setup)


class Worktrees(Needs):
    """#1 is in Review on branch `feat`, unmerged; #2 depends on it."""

    def setUp(self):
        super().setUp()
        self.project = os.path.join(self.home, "project")
        subprocess.run(["git", "init", "-q", "-b", "main", self.project], check=True, env=GIT_ENV)
        git(self.project, "commit", "-q", "--allow-empty", "-m", "first")
        self.feat = os.path.join(self.home, "feat")
        git(self.project, "worktree", "add", "-q", "-b", "feat", self.feat)
        self.commit("a.txt")
        self.cards("executing", "tasks", project=self.project)
        self.board("link", 1, "--terminal", "t1", "--session", A)
        self.board("edit", 1, "--branch", "feat", "--target", "main", "--worktree", self.feat)
        self.tree = os.path.join(self.project, ".claude", "worktrees", "card-2-sp1")

    def commit(self, name):
        open(os.path.join(self.feat, name), "w").close()
        git(self.feat, "add", name)
        git(self.feat, "commit", "-q", "-m", name)

    def on_top(self):
        self.needs(2, 1, review=True)
        self.queue(2)
        self.hook(STOP)
        self.launch()

    def test_review_branches_from_the_other_cards_branch(self):
        self.on_top()
        self.assertTrue(os.path.exists(os.path.join(self.tree, "a.txt")))
        self.assertTrue(has_ref(self.project, "refs/heads/worktree-card-2-sp1"))
        self.assertIn("--worktree=card-2-sp1", self.runs[0])
        self.assertTrue(self.need(2)["base"])
        said = self.agent(session=self.card(2)["session"]["id"], terminal="t51")
        self.assertIn("must contain its branch feat", said)

    def test_done_starts_as_usual_in_its_own_worktree(self):
        self.needs(2, 1)
        self.queue(2)
        self.board("move", 1, "done")
        self.launch()
        self.assertIn("--worktree=card-2-sp1", self.runs[0])
        self.assertFalse(os.path.exists(self.tree), "Claude makes it")
        self.assertFalse(self.need(2)["base"])

    def test_without_a_branch_or_in_another_project_it_starts_as_usual(self):
        self.board("edit", 1, "--branch", "", "--target", "", "--worktree", "")
        self.on_top()
        self.assertFalse(os.path.exists(self.tree))
        other = os.path.join(self.home, "other")
        subprocess.run(["git", "init", "-q", "-b", "feat", other], check=True, env=GIT_ENV)
        git(other, "commit", "-q", "--allow-empty", "-m", "first")
        self.board("edit", 1, "--branch", "feat")
        self.board("add", "elsewhere", "--column", "tasks", "--project", other)
        self.needs(3, 1, review=True)
        self.board("move", 3, "executing")
        self.assertFalse(self.need(3)["base"])

    def test_the_board_asks_for_the_worktree_of_a_start_of_its_own(self):
        self.hook(STOP)
        self.needs(2, 1, review=True)
        self.queue(2)
        self.assertFalse(self.queued(2))
        self.assertTrue(self.need(2)["base"])
        self.assertEqual(self.board("worktree", 2), {"worktree": "card-2-sp1"})
        self.assertTrue(os.path.exists(os.path.join(self.tree, "a.txt")))
        self.board("move", 2, "tasks", "--undo")
        self.assertEqual((self.need(2)["met"], self.need(2)["base"]), (False, False))
        self.board("add", "no git", "--column", "tasks", "--project", self.plain)
        self.assertEqual(self.board("worktree", 3), {"worktree": None})

    def test_a_card_without_a_project_gets_the_repository_it_works_in(self):
        self.board("--folder", self.project, "add", "third", "--column", "tasks")
        self.board("link", 3, "--session", B, "--worktree", "card-3-sp1", "--cwd", self.project)
        self.assertEqual(self.card(3)["project"], self.project)

    def test_sent_back_and_finished_again(self):
        self.on_top()
        session = self.card(2)["session"]
        self.board("move", 1, "tasks", "--note", "not yet")
        self.assertFalse(self.launch())
        self.assertEqual((self.need(2)["back"], self.card(2)["column"]), (True, "executing"))
        self.assertIn("was sent back", self.run_kanban(["board", "--space", "sp1", "show", 2]).stdout)
        self.board("move", 1, "executing")
        self.hook(STOP)
        self.assertTrue(self.launch())
        self.assertEqual((len(self.runs), len(self.sent)), (1, 1))
        self.assertEqual(self.sent[0][2], "t51")
        self.assertIn("git merge feat", self.sent[0][3])
        self.assertIn("finished again", self.agent(session=session["id"], terminal="t51"))
        self.hook(STOP, session["id"], "t51")
        self.assertEqual((self.card(2)["column"], self.need(2)["told"]), ("review", False))
        self.board("edit", 1, "--title", "x")
        self.assertFalse(self.launch(), "told once")

    def again(self):
        self.board("move", 1, "tasks")
        self.board("move", 1, "executing")
        self.hook(STOP)

    def test_one_in_review_goes_back_to_executing_to_catch_up(self):
        self.on_top()
        self.hook(STOP, self.card(2)["session"]["id"], "t51")
        self.assertEqual(self.card(2)["column"], "review")
        self.state = "done"
        self.again()
        self.launch()
        card = self.card(2)
        self.assertEqual((card["column"], card["feedback"], len(self.sent)), ("executing", None, 1))

    def test_a_closed_session_is_resumed_with_its_own_settings(self):
        self.on_top()
        session = self.card(2)["session"]["id"]
        self.again()
        with mock.patch.object(kanban, "hc", lambda c, t=None, *a, **k: {} if t == "t51" else self.hc(c, t)):
            self.launch()
        run = self.runs[1]
        self.assertEqual(run[run.index("--resume") + 1], session)
        self.assertIn("--model=haiku", run)
        self.assertIn("git merge feat", run[-1])

    def test_a_card_in_stuck_hears_it_when_it_goes_on(self):
        self.on_top()
        session = self.card(2)["session"]["id"]
        self.hook({"hook_event_name": "PreToolUse", "tool_name": "AskUserQuestion", "tool_input": {"questions": [{"question": "Which?"}]}}, session, "t51")
        self.again()
        self.assertFalse(self.launch())
        self.hook({"hook_event_name": "PostToolUse", "tool_name": "AskUserQuestion"}, session, "t51")
        self.assertTrue(self.launch())
        self.assertEqual(len(self.sent), 1)

    def test_a_session_that_cant_be_told(self):
        self.on_top()
        self.state = "blocked"
        self.again()
        self.launch()
        self.assertEqual((self.card(2)["column"], self.need(2)["due"]), ("executing", True))
        self.state, self.fails = "idle", "the terminal is gone"
        with mock.patch.object(kanban.time, "sleep"):
            self.board("edit", 1, "--title", "x")
            self.launch()
        self.assertEqual(self.card(2)["column"], "stuck")
        self.assertIn("the terminal is gone", self.card(2)["stuck"])

    def test_it_cant_be_accepted_first(self):
        self.on_top()
        self.hook(STOP, self.card(2)["session"]["id"], "t51")
        for args in (["accept", 2], ["accept", 2, "--just"], ["move", 2, "done"]):
            error = self.board(*args, ok=False)["error"]
            self.assertEqual(error["code"], "waits")
            self.assertIn("#1", error["message"])
        git(self.project, "merge", "-q", "--no-ff", "-m", "merge", "feat")
        self.assertEqual(self.board("accept", 1)["column"], "done")
        self.assertFalse(self.need(2)["base"])
        self.assertEqual(self.board("accept", 2, "--just")["column"], "done")

    def test_a_deleted_card_doesnt_hold_accept(self):
        self.on_top()
        self.hook(STOP, self.card(2)["session"]["id"], "t51")
        self.board("rm", 1)
        self.assertEqual(self.board("accept", 2, "--just")["column"], "done")

    def test_accepted_and_still_being_merged_isnt_sent_back(self):
        self.on_top()
        self.board("accept", 1)
        self.assertEqual((self.card(1)["column"], bool(self.card(1)["merging"])), ("executing", True))
        self.assertFalse(self.need(2)["back"])


if __name__ == "__main__":
    import unittest
    unittest.main()
