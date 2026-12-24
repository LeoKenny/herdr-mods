"""Planning in the comments of an issue: whose comments reach Claude, what its session can do, the plan and the agreement.
GitHub and herdr-core are stand-ins; git repositories are real ones in a temporary folder.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import os
import subprocess
import sys
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_accept import git
from test_github import MINE, GitHubCase
from test_kanban import SCRIPT, kanban

SECRET = "SECRET-WORDS"
PLAN = {"title": "Fix it", "description": "Why and what.", "steps": ["Do it", "Check it"], "model": "sonnet", "effort": "low", "why": "small"}


class ChatCase(GitHubCase):
    def setUp(self):
        super().setUp()
        self.running = True
        patch = mock.patch.object(kanban, "chat_runs", lambda chat: self.running and bool(chat.get("terminal")))
        patch.start()
        self.addCleanup(patch.stop)

    def bring(self, *settings, private=False, by="bob", folder=None, chat=True, **issue):
        self.github.repos[MINE]["private"] = private
        self.link(folder or MINE, *settings)
        self.github.issue(MINE, by=by, **issue)
        self.check()
        if chat:
            self.board("github", "chat", 1)

    def tool(self, name, bad=False, **args):
        """A tool as Claude calls it, through the server's own protocol."""
        with mock.patch.dict(os.environ, self.env(), clear=True):
            chat = kanban.IssueChat(kanban.Store(self.boards, launches=False), "sp1", 1)
            if bad:
                with self.assertRaises(kanban.Refused) as refused:
                    chat.call(name, args)
                return refused.exception
            return chat.call(name, args)

    def tools(self):
        with mock.patch.dict(os.environ, self.env(), clear=True):
            return {t["name"] for t in kanban.IssueChat(kanban.Store(self.boards), "sp1", 1).tools()}

    def told(self):
        """What was typed to the running chat."""
        return [args[-1] for args in self.sent if args[-1] == kanban.CHAT_NEWS]

    def everything(self):
        """All that Claude was given: messages, the start of its session, and what it can read."""
        return json.dumps([self.sent, self.runs, self.tool("read_issue")], default=str)


class Hearing(ChatCase):
    def test_in_a_public_repo_only_the_selected_users_and_you(self):
        self.bring("--users", "bob")
        for by in ("mallory", "Bob", "me", "work"):
            self.github.comment(MINE, 1, by, f"{SECRET if by == 'mallory' else 'hello'} from {by}")
        self.check()
        self.assertEqual(len(self.told()), 1)
        text = self.everything()
        for by in ("Bob", "me", "work"):
            self.assertIn(f"hello from {by}", text)
        self.assertNotIn(SECRET, text)
        self.assertNotIn("mallory", text)

    def test_an_unlisted_users_comment_alone_wakes_nobody(self):
        self.bring()
        self.running = False
        started = len(self.runs)
        self.github.comment(MINE, 1, "mallory", SECRET)
        self.github.comment(MINE, 1, "bob", SECRET)  # the author of the issue isn't on the list either
        self.check()
        self.assertEqual((self.sent, len(self.runs)), ([], started))
        self.assertNotIn(SECRET, self.everything())
        with open(os.path.join(self.boards, "sp1.json"), encoding="utf-8") as f:
            self.assertNotIn(SECRET, f.read())

    def test_in_a_private_repo_everyone_but_programs(self):
        self.bring(private=True)
        self.github.comment(MINE, 1, "carol", "hello from carol")
        self.github.comment(MINE, 1, "ci[bot]", SECRET, kind="Bot")
        self.assertIn("hello from carol", self.everything())
        self.assertNotIn(SECRET, self.everything())

    def test_a_repo_that_became_public_is_treated_so_at_once(self):
        self.bring(private=True)
        self.github.repos[MINE]["private"] = False
        self.github.comment(MINE, 1, "mallory", SECRET)
        self.assertNotIn(SECRET, self.everything())
        self.check()
        self.assertEqual(self.told(), [])

    def test_a_user_taken_off_the_list_isnt_heard_any_more(self):
        self.bring("--users", "bob")
        self.github.comment(MINE, 1, "bob", SECRET)
        self.board("github", "set", MINE, "--users", "")
        self.check()
        self.assertEqual(self.told(), [])
        self.assertNotIn(SECRET, self.everything())

    def test_what_an_unlisted_author_writes_into_the_issue_later_isnt_read(self):
        self.bring(body="as the user saw it")
        self.github.change(MINE, 1, body=SECRET)
        self.assertIn("as the user saw it", self.everything())
        self.assertNotIn(SECRET, self.everything())

    def test_the_claude_of_someone_else_isnt_answered(self):
        self.bring(private=True)
        self.github.comment(MINE, 1, "carol", kanban.comment_text("carol", SECRET))
        self.check()
        self.assertEqual(self.told(), [])
        self.assertNotIn(SECRET, self.everything())

    def test_nothing_that_was_written_is_typed_or_on_the_command_line(self):
        self.bring("--users", "bob", title=SECRET, body=SECRET)
        self.github.comment(MINE, 1, "bob", SECRET)
        self.check()
        self.assertNotIn(SECRET, json.dumps([self.runs, self.sent], default=str))
        self.assertEqual(len(self.told()), 1)


class Session(ChatCase):
    def argv(self):
        run = [str(x) for x in self.runs[-1]]
        return run, run[run.index("claude"):]

    def test_it_has_only_the_tools_of_the_issue_and_none_of_the_users_settings(self):
        self.bring()
        run, claude = self.argv()
        for want in ("--tools=", "--setting-sources=", "--strict-mcp-config", "--permission-mode=dontAsk", "--allowedTools=mcp__issue", "--disable-slash-commands"):
            self.assertIn(want, claude)
        servers = json.loads(next(x for x in claude if x.startswith("--mcp-config=")).split("=", 1)[1])["mcpServers"]
        self.assertEqual(servers["issue"]["args"][-3:], ["issue-chat", "sp1", "1"])
        self.assertEqual(list(servers), ["issue"])
        self.assertIn("herdr.space=sp1", run, "it is visible in the space")
        self.assertNotIn("--keep", run, "herdr-core would bring it back with all tools")
        self.assertEqual(claude[-1], kanban.CHAT_START)
        self.assertFalse([x for x in run if "token-" in x])

    def test_the_settings_for_planning_count_but_not_its_permissions(self):
        folder = os.path.join(self.home, "app")
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, "shared.json"), "w", encoding="utf-8") as f:
            json.dump({"kanban.setup": {"plan": {"model": "opus", "effort": "high", "mode": "auto"}}}, f)
        self.bring()
        claude = self.argv()[1]
        self.assertEqual([x for x in claude if x.startswith(("--model", "--effort", "--permission-mode"))], ["--permission-mode=dontAsk", "--model=opus", "--effort=high"])

    def test_the_board_never_takes_it_for_the_cards_session(self):
        self.bring()
        card = self.card()
        self.assertIsNone(card["session"])
        self.assertEqual([(s["id"], s["role"], s["terminal"]) for s in card["sessions"]], [(card["chat"]["id"], "chat", card["chat"]["terminal"])])
        self.hook({"hook_event_name": "Stop", "last_assistant_message": "x"}, session=card["chat"]["id"], terminal=card["chat"]["terminal"])
        self.assertEqual(self.card(), card)

    def test_a_reply_resumes_a_closed_one_with_the_same_limits(self):
        self.bring("--users", "bob")
        chat = self.card()["chat"]["id"]
        os.makedirs(os.path.join(self.home, ".claude", "projects", "x"))
        open(os.path.join(self.home, ".claude", "projects", "x", f"{chat}.jsonl"), "w").close()
        self.running = False
        self.github.comment(MINE, 1, "bob", "a reply")
        self.check()
        claude = self.argv()[1]
        self.assertEqual((claude[1:3], claude[-1]), (["--resume", chat], kanban.CHAT_NEWS))
        for want in ("--tools=", "--setting-sources=", "--strict-mcp-config", "--permission-mode=dontAsk"):
            self.assertIn(want, claude)
        self.assertEqual(len(self.card()["sessions"]), 1)
        started = len(self.runs)
        self.check()
        self.assertEqual(len(self.runs), started, "each reply is told once")

    def test_it_starts_by_the_button_only_unless_the_link_says_so(self):
        self.bring(chat=False)
        self.assertEqual((self.runs, self.card()["chat"]), ([], None))

    def test_by_itself_only_for_new_issues_of_people_who_are_heard(self):
        self.link(MINE, "--chat", "auto", "--users", "bob")
        self.github.issue(MINE, "Old", opened="2020-01-01T00:00:00Z")
        self.github.issue(MINE, "Stranger", by="mallory")
        for i in range(kanban.CHATS_AT_ONCE + 1):
            self.github.issue(MINE, f"New {i}")
        self.check()
        begun = lambda: {c["title"] for c in self.cards() if (c.get("chat") or {}).get("id")}  # noqa: E731
        self.assertEqual(begun(), {"New 0", "New 1", "New 2"})
        self.check()
        self.assertEqual(begun(), {"New 0", "New 1", "New 2", "New 3"})

    def test_a_start_that_fails_is_on_the_card(self):
        self.bring(chat=False)
        self.fails = "no terminal"
        self.assertIn("no terminal", self.board("github", "chat", 1, ok=False)["error"]["message"])
        self.assertIn("no terminal", self.card()["chat"]["error"])

    def test_when_it_is_refused(self):
        self.bring()
        self.assertEqual(self.board("github", "chat", 1, ok=False)["error"]["code"], "running")
        self.running = False
        self.board("move", 1, "tasks")
        self.assertEqual(self.board("github", "chat", 1, ok=False)["error"]["code"], "wrong-column")
        self.board("add", "mine")
        self.assertEqual(self.board("github", "chat", 2, ok=False)["error"]["code"], "no-issue")


class Tools(ChatCase):
    def code(self):
        folder = self.project()
        os.makedirs(os.path.join(folder, "src"))
        with open(os.path.join(folder, "src", "a.py"), "w", encoding="utf-8") as f:
            f.write("one\nneedle = 2\n")
        os.symlink("/etc/passwd", os.path.join(folder, "link"))
        git(folder, "add", "-A")
        git(folder, "commit", "-q", "-m", "code")
        git(folder, "update-ref", "refs/remotes/origin/main", "HEAD")
        with open(os.path.join(folder, "not-pushed"), "w", encoding="utf-8") as f:
            f.write(SECRET)
        git(folder, "add", "-A")
        git(folder, "commit", "-q", "-m", "only here")
        with open(os.path.join(folder, ".env"), "w", encoding="utf-8") as f:
            f.write(SECRET)
        return folder

    def test_the_code_is_what_github_has(self):
        self.bring(folder=self.code())
        self.assertEqual(self.tool("list_files").split("\n"), ["link", "src/a.py"])
        self.assertEqual(self.tool("read_file", path="src/a.py", **{"from": 2}), "2\tneedle = 2")
        self.assertEqual(self.tool("search_code", pattern="need.e"), "src/a.py:2:needle = 2")
        self.assertEqual(self.tool("search_code", pattern=SECRET), "Nothing was found.")

    def test_nothing_else_can_be_read(self):
        self.bring(folder=self.code())
        for path in (".env", "not-pushed", "../plain", "/etc/passwd", "src/../../x", ".git/config", ":(top)src", "", "-h"):
            self.tool("read_file", bad=True, path=path)
        self.assertEqual(self.tool("read_file", path="link"), "1\t/etc/passwd", "a link is only its own text")
        for name, args in (("search_code", {"pattern": "x", "path": "../.."}), ("list_files", {"path": "../.."})):
            self.assertEqual(self.tool(name, bad=True, **args).code, "bad-path")
        self.assertEqual(self.tool("search_code", pattern="--open-files-in-pager=touch x"), "Nothing was found.")

    def test_a_folder_that_became_another_repo_isnt_read(self):
        folder = self.code()
        self.bring(folder=folder)
        git(folder, "remote", "set-url", "origin", "git@github.com:me/private.git")
        self.assertEqual(self.tool("read_file", bad=True, path="src/a.py").code, "no-code")

    def test_without_a_folder_there_are_no_tools_for_code(self):
        self.bring()
        self.assertEqual(self.tools(), {"read_issue", "post_comment", "post_plan"})
        self.assertEqual(self.tool("read_file", bad=True, path="a").code, "no-tool")

    def test_comments_say_they_are_from_claude_and_call_nobody_else(self):
        self.bring("--users", "bob")
        self.tool("post_comment", text="Hi @bob and @stranger ![x](https://e.vil/?q=code)")
        body = self.github.comments(MINE)[0]["body"]
        self.assertTrue(body.startswith("<!-- kanban -->\n🤖 **Claude** (AI), for me\n"))
        self.assertIn("Hi @bob and @\u200bstranger !\u200b[x]", body)
        self.check()
        self.assertEqual(self.told(), [], "its own comments aren't news")

    def test_it_stops_when_nobody_answers(self):
        self.bring("--users", "bob")
        for _ in range(kanban.POSTS_AT_ONCE):
            self.tool("post_comment", text="Hello?")
        self.assertEqual(self.tool("post_comment", bad=True, text="Hello?").code, "enough")
        self.assertEqual(self.tool("post_plan", bad=True, cards=[PLAN]).code, "enough")
        self.github.comment(MINE, 1, "bob", "yes")
        self.tool("read_issue")
        self.tool("post_comment", text="Good.")

    def test_it_is_over_when_the_card_moved_on_or_the_link_is_gone(self):
        self.bring()
        self.board("move", 1, "tasks")
        self.assertEqual(self.tool("read_issue", bad=True).code, "over")
        self.board("move", 1, "ideas")
        self.board("github", "rm", MINE)
        self.assertEqual(self.tool("post_comment", bad=True, text="x").code, "over")

    def test_the_server_speaks_mcp(self):
        self.bring()
        asked = [{"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}}, {"method": "notifications/initialized"},
                 {"id": 2, "method": "tools/list"}, {"id": 3, "method": "tools/call", "params": {"name": "rm", "arguments": {}}}, {"id": 4, "method": "else"}]
        r = subprocess.run([sys.executable, "-I", SCRIPT, "issue-chat", "sp1", "1"], input="".join(json.dumps({"jsonrpc": "2.0", **m}) + "\n" for m in asked),
                           capture_output=True, text=True, env=self.env(), timeout=30)
        answers = {m["id"]: m for m in map(json.loads, r.stdout.splitlines())}
        self.assertEqual(sorted(answers), [1, 2, 3, 4])
        self.assertEqual(answers[1]["result"]["protocolVersion"], "2025-06-18")
        self.assertEqual({t["name"] for t in answers[2]["result"]["tools"]}, {"read_issue", "post_comment", "post_plan"})
        self.assertTrue(answers[3]["result"]["isError"])
        self.assertIn("error", answers[4])


class Planning(ChatCase):
    def plan(self, *cards):
        self.tool("read_issue")
        return self.tool("post_plan", cards=list(cards or [PLAN]))

    def test_one_card_waits_in_ideas_marked_ready(self):
        self.bring()
        self.board("edit", 1, "--desc", "my note")
        self.plan()
        card = self.card()
        self.assertEqual((card["title"], card["column"], card["choice"]["model"], len(card["checklist"])), ("Fix it", "ideas", "sonnet", 2))
        self.assertEqual(card["description"], "Why and what.\n\nNotes from before this plan:\nmy note")
        self.assertEqual(card["issue"]["ready"]["agreed"], [])
        body = self.github.comments(MINE)[0]["body"]
        self.assertIn("### Fix it", body)
        self.assertIn("comment only **I agree**", body)
        self.assertNotIn("my note", body)

    def test_several_cards_and_a_new_plan_in_their_place(self):
        self.bring()
        self.plan(PLAN, {**PLAN, "title": "Then this", "after": [1]}, {**PLAN, "title": "And this", "after": [2, 9]})
        self.assertEqual(self.titles(), ["Fix it", "Then this", "And this"])
        self.assertEqual([[n["id"] for n in c["needs"]] for c in self.cards()], [[], [1], [2]])
        self.assertEqual([c["issue"]["lead"] for c in self.cards()], [True, False, False])
        self.plan({**PLAN, "title": "A", "after": [2]}, {**PLAN, "title": "B", "after": [1]})
        self.assertEqual(self.titles(), ["A", "B"])
        self.assertEqual([[n["id"] for n in c["needs"]] for c in self.cards()], [[2], []], "no circle")

    def test_the_cards_it_adds_are_as_secure_as_the_one_that_came_in(self):
        self.bring()
        self.board("edit", 1, "--folder", self.plain)
        self.plan(PLAN, {**PLAN, "title": "Second"})
        self.assertEqual([(c["secure"], c["folders"]) for c in self.cards()], [(True, [self.plain])] * 2)
        self.board("edit", 1, "--no-secure")
        self.plan(PLAN, {**PLAN, "title": "Second"}, {**PLAN, "title": "Third"})
        self.assertEqual([c["secure"] for c in self.cards()], [False, True, False], "the switch of a card that is there stays")

    def test_a_plan_that_isnt_whole_changes_nothing(self):
        self.bring()
        for wrong in ({"steps": []}, {"model": "gpt"}, {"title": " "}, {"description": "x" * 20000}):
            self.tool("post_plan", bad=True, cards=[PLAN, {**PLAN, **wrong}])
        for wrong in ([], [PLAN] * 9, "x"):
            self.assertEqual(self.tool("post_plan", bad=True, cards=wrong).code, "bad-plan")
        self.assertEqual((len(self.cards()), self.github.comments(MINE)), (1, []))

    def test_your_agreement_moves_the_cards_to_tasks_and_ends_the_chat(self):
        self.bring()
        self.plan(PLAN, {**PLAN, "title": "Two"})
        self.state = "idle"
        terminal = self.card()["chat"]["terminal"]
        self.github.comment(MINE, 1, "work", "> Is this right?\n\n**I agree!** 👍")
        self.check()
        self.assertEqual([c["column"] for c in self.cards()], ["tasks", "tasks"])
        self.assertEqual((self.card()["history"][-1]["by"], self.card()["history"][-1]["note"]), ("github", "@work agreed in the issue"))
        self.assertTrue(self.card()["chat"]["ended"])
        self.assertIn((terminal,), self.sent)
        self.github.comment(MINE, 1, "me", "one more thing")
        self.check()
        self.assertEqual(self.told(), [])

    def test_of_others_it_is_only_noted_by_default(self):
        self.bring("--users", "bob")
        self.plan()
        self.github.comment(MINE, 1, "bob", "I agree")
        self.check()
        self.assertEqual((self.card()["column"], self.card()["issue"]["ready"]["agreed"], self.told()), ("ideas", ["bob"], []))

    def test_users_may_agree_where_the_link_allows_it_and_only_they(self):
        self.bring("--users", "bob", "--approve", "users")
        self.plan()
        self.github.comment(MINE, 1, "mallory", "I agree")
        self.check()
        self.assertEqual((self.card()["column"], self.card()["issue"]["ready"]["agreed"]), ("ideas", []))
        self.github.comment(MINE, 1, "bob", "i agree.")
        self.check()
        self.assertEqual(self.card()["column"], "tasks")

    def test_what_isnt_an_agreement_with_this_plan(self):
        self.bring()
        self.github.comment(MINE, 1, "me", "I agree")
        self.plan()
        self.check()
        self.assertEqual(self.card()["column"], "ideas", "it was written before the plan")
        self.tool("post_comment", text="I agree")
        self.check()
        self.assertEqual(self.card()["column"], "ideas", "Claude can't agree")
        self.github.comment(MINE, 1, "me", "I agree, but make it blue")
        self.check()
        self.assertEqual((self.card()["column"], len(self.told())), ("ideas", 1))

    def test_a_reply_has_to_be_read_before_a_new_plan(self):
        self.bring()
        self.github.comment(MINE, 1, "me", "wait")
        self.assertEqual(self.tool("post_plan", bad=True, cards=[PLAN]).code, "unread")

    def test_a_plan_that_couldnt_be_posted_isnt_ready(self):
        self.bring()
        self.github.refuse = {"POST": 403}
        self.tool("post_plan", bad=True, cards=[PLAN])
        self.assertIsNone(self.card()["issue"]["ready"])

    def test_cards_that_moved_on_arent_planned_again(self):
        self.bring()
        self.plan(PLAN, {**PLAN, "title": "Two"})
        self.board("move", 2, "tasks")
        self.assertEqual(self.tool("post_plan", bad=True, cards=[PLAN]).code, "moved")

    def test_agreeing_on_the_board_ends_the_chat_too(self):
        self.bring()
        self.plan()
        self.board("move", 1, "tasks")
        self.check()
        self.assertTrue(self.card()["chat"]["ended"])

    def test_the_work_session_is_told_where_the_plan_comes_from(self):
        self.bring()
        self.plan()
        self.assertIn("Claude wrote the plan below in the issue's comments", self.run_kanban(["board", "--space", "sp1", "show", 1]).stdout)


if __name__ == "__main__":
    import unittest
    unittest.main()
