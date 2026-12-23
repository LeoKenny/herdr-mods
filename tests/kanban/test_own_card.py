"""What an agent changes on its own card without writing all of it again, and --json.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import unittest

from test_kanban import Case


class Description(Case):
    def setUp(self):
        super().setUp()
        self.linked()
        self.agent("edit", "--desc", "First part.\n\n- one\n- two")

    def text(self):
        return self.card()["description"]

    def test_append_adds_a_paragraph(self):
        self.agent("edit", "--append", " Second part. ")
        self.assertEqual(self.text(), "First part.\n\n- one\n- two\n\nSecond part.")
        self.agent("edit", "--append", "-", stdin="Third\n")
        self.assertTrue(self.text().endswith("Second part.\n\nThird"))

    def test_append_to_nothing_is_the_description(self):
        self.agent("edit", "--desc", "")
        self.agent("edit", "--append", "Only this")
        self.assertEqual(self.text(), "Only this")
        self.agent("edit", "--append", "  ", ok=False)

    def test_replace_changes_one_passage(self):
        self.agent("edit", "--replace", "- one", "- 1", "--title", "New title")
        self.assertEqual((self.text(), self.card()["title"]), ("First part.\n\n- 1\n- two", "New title"))
        self.agent("edit", "--replace", "\n- two", "")
        self.assertEqual(self.text(), "First part.\n\n- 1")
        self.agent("edit", "--replace", "- 1", "-", stdin="- a\n- b\n")
        self.assertEqual(self.text(), "First part.\n\n- a\n- b")

    def test_a_passage_that_is_not_there_once_changes_nothing(self):
        before = self.text()
        self.assertIn("isn't in", self.agent("edit", "--replace", "- three", "x", "--title", "No", ok=False))
        self.assertIn("2 times", self.agent("edit", "--replace", "\n- ", "x", ok=False))
        self.agent("edit", "--replace", "", "x", ok=False)
        self.agent("edit", "--replace", "-", "-", ok=False)
        self.assertEqual((self.text(), self.card()["title"]), (before, "Kanban mod"))

    def test_only_one_way_at_a_time(self):
        self.assertEqual(self.run_kanban(["edit", "--desc", "a", "--append", "b"]).returncode, 2)


class Steps(Case):
    def setUp(self):
        super().setUp()
        self.linked()
        self.agent("step", "add", "a", "b", "c")

    def steps(self):
        return [("x " if s["done"] else "") + s["text"] for s in self.card()["checklist"]]

    def test_insert(self):
        self.agent("step", "add", "new 1", "new 2", "--at", 2)
        self.assertEqual(self.steps(), ["a", "new 1", "new 2", "b", "c"])
        self.agent("step", "add", "end", "--at", 6)
        self.assertEqual(self.steps()[-1], "end")
        for n in (0, 8, -1):
            self.agent("step", "add", "no", "--at", n, ok=False)
        self.assertEqual(len(self.steps()), 6)

    def test_move(self):
        self.agent("step", "done", 3)
        self.agent("step", "move", 3, 1)
        self.assertEqual(self.steps(), ["x c", "a", "b"])
        self.agent("step", "move", 1, 3)
        self.assertEqual(self.steps(), ["a", "b", "x c"])
        self.agent("step", "move", 4, 1, ok=False)
        self.agent("step", "move", 1, 4, ok=False)
        self.assertEqual(self.steps(), ["a", "b", "x c"])

    def test_move_with_two_equal_steps(self):
        self.agent("step", "set", "same", "other", "same")
        self.agent("step", "move", 3, 2)
        self.assertEqual(self.steps(), ["same", "same", "other"])

    def test_set_replaces_the_open_steps_and_keeps_the_ticked(self):
        self.agent("step", "done", 2)
        self.agent("step", "set", "d", "e")
        self.assertEqual(self.steps(), ["x b", "d", "e"])
        self.agent("step", "set", "f", " ", ok=False)
        self.assertEqual(self.steps(), ["x b", "d", "e"])

    def test_the_user_has_them_too(self):
        self.board("step", 1, "add", "first", "--at", 1)
        self.board("step", 1, "move", 1, 2)
        self.board("edit", 1, "--append", "more")
        self.assertEqual(self.steps(), ["a", "first", "b", "c"])
        self.assertEqual(self.card()["description"], "more")

    def test_a_helper_still_only_adds_and_ticks(self):
        self.board("link", 1, "--terminal", "t2", "--helper")
        helper = {"terminal": "t2", "session": "22222222-2222-4222-8222-222222222222"}
        self.agent("step", "add", "mine", "--at", 1, **helper)
        for command in (["step", "set", "x"], ["step", "move", 1, 2], ["edit", "--append", "x"]):
            self.assertIn("helps with the card", self.agent(*command, ok=False, **helper))


class Json(Case):
    def json(self, *args, **kw):
        return json.loads(self.agent(*args, **kw))

    def test_every_command_answers_with_the_card(self):
        self.linked("ideas")
        for before in (True, False):  # --json before the command or at its end
            def run(*args):
                return self.json("--json", *args) if before else self.json(*args, "--json")
            self.assertEqual(run()["id"], 1)
            self.assertIn("checklist", run("show"))
            self.assertEqual(run("edit", "--title", "T")["title"], "T")
            self.assertEqual(run("step", "add", "a")["checklist"][-1], {"text": "a", "done": False})
            self.assertTrue(run("step", "done", 1)["checklist"][0]["done"])
            self.assertEqual(run("idea", "Other")["column"], "ideas")
            self.assertEqual([c["title"] for c in run("ideas")][:2], ["T", "Other"])
        for command, column in ((["agree"], "tasks"), (["start"], "executing"), (["stuck", "why"], "stuck"),
                                (["start"], "executing"), (["review", "did it"], "review")):
            self.assertEqual(self.json(*command, "--json")["column"], column)

    def test_refusals_too(self):
        r = self.run_kanban(["--json"], CLAUDECODE="1", HC_TERMINAL_ID="t9")
        self.assertEqual((r.returncode, r.stderr, json.loads(r.stdout)["error"]["code"]), (1, "", "no-card"))
        self.linked()
        r = self.run_kanban(["step", "done", "4", "--json"], CLAUDECODE="1", HC_TERMINAL_ID="t1")
        self.assertEqual(json.loads(r.stdout)["error"]["code"], "no-step")

    def test_the_users_side_takes_it_at_the_end_too(self):
        self.linked()
        r = self.run_kanban(["board", "--space", "sp1", "ls", "--json"])
        self.assertEqual(json.loads(r.stdout)["cards"][0]["id"], 1)


if __name__ == "__main__":
    unittest.main()
