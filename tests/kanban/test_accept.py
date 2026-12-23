"""Accept of a card: the work's branch, its merge into the target, the clean-up, and the hook's answer.

Each test makes real git repositories: a clone with a bare folder as its origin, a worktree of the
card's branch, and the card's board in a temporary home.

    python3 -I -m unittest discover -s tests/kanban
"""
import json
import os
import shutil
import subprocess
import unittest

from test_kanban import A, Case

GIT_ENV = {"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull, "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}
STOP = {"hook_event_name": "Stop", "last_assistant_message": "the work is done"}


def git(folder, *args, ok=True):
    r = subprocess.run(["git", "-C", folder, "-c", "user.name=test", "-c", "user.email=test@example.com",
                        "-c", "init.defaultBranch=main", *args],
                       capture_output=True, text=True, env=GIT_ENV)
    if ok:
        assert r.returncode == 0, f"git {args}: {r.stderr}"
    return r


def has_ref(folder, ref):
    return git(folder, "rev-parse", "--verify", "--quiet", ref, ok=False).returncode == 0


class Repo(Case):
    """A project with an origin, its main checkout on main, and card #1 on branch `feat` in a worktree."""

    def setUp(self):
        super().setUp()
        root = self.tmp.name
        self.origin = os.path.join(root, "origin.git")
        self.project = os.path.join(root, "project")
        self.worktree = os.path.join(root, "feat-tree")
        subprocess.run(["git", "init", "-q", "--bare", self.origin], check=True, env=GIT_ENV)
        subprocess.run(["git", "init", "-q", "-b", "main", self.project], check=True, env=GIT_ENV)
        with open(os.path.join(self.project, "app.txt"), "w") as f:
            f.write("one\n")
        git(self.project, "add", "app.txt")
        git(self.project, "commit", "-q", "-m", "first")
        git(self.project, "remote", "add", "origin", self.origin)
        git(self.project, "push", "-q", "-u", "origin", "main")
        git(self.project, "worktree", "add", "-q", "-b", "feat", self.worktree, "main")
        with open(os.path.join(self.worktree, "feature.txt"), "w") as f:
            f.write("feature\n")
        git(self.worktree, "add", "feature.txt")
        git(self.worktree, "commit", "-q", "-m", "the feature")
        self.board("add", "Feature", "--column", "review", "--project", self.project)

    def write_work(self, branch="feat", target="main"):
        return self.board("edit", 1, "--branch", branch, "--target", target, "--worktree", self.worktree)

    def merge(self, push_target=True, push_branch=True):
        """Merges feat into the target in the main checkout, and pushes what the test says."""
        git(self.project, "merge", "-q", "--no-ff", "feat", "-m", "merge feat")
        if push_target:
            git(self.project, "push", "-q", "origin", "main")
        if push_branch:
            git(self.worktree, "push", "-q", "origin", "feat")

    def commit_on_main(self, folder=None, push=True):
        """Work committed straight on main, with the card naming main as its branch and its target."""
        folder = folder or self.project
        with open(os.path.join(folder, "direct.txt"), "w") as f:
            f.write("direct\n")
        git(folder, "add", "direct.txt")
        git(folder, "commit", "-q", "-m", "straight on main")
        if push:
            git(folder, "push", "-q", "origin", "main")
        self.board("edit", 1, "--branch", "main", "--target", "main", "--worktree", folder)

    def target_dev(self, branch="main", folder=None, merged=True, push=True):
        """A card whose branch is merged into `dev`, instead of the other way around."""
        git(self.project, "branch", "dev", branch if merged else f"{branch}~1")
        if push:
            git(self.project, "push", "-q", "origin", "dev")
        self.board("edit", 1, "--branch", branch, "--target", "dev", "--worktree", folder or self.project)

    def commit(self, folder, name="more.txt"):
        with open(os.path.join(folder, name), "w") as f:
            f.write("more\n")
        git(folder, "add", name)
        git(folder, "commit", "-q", "-m", name)

    def assert_on_origin(self, branch):
        self.assertIn(branch, git(self.origin, "branch", "--list", branch).stdout)

    def assert_main_is_kept(self):
        self.assertTrue(has_ref(self.project, "refs/heads/main"))
        self.assertIn("main", git(self.origin, "branch", "--list", "main").stdout)

    def accept(self, *extra, ok=True):
        return self.board("accept", 1, *extra, ok=ok)

    def column(self):
        return self.card()["column"]

    def agent_says(self, terminal="t1", session=A):
        return self.run_kanban(["show"], "", CLAUDECODE="1", HC_TERMINAL_ID=terminal,
                               CLAUDE_CODE_SESSION_ID=session).stdout


class Writing(Repo):
    def test_edit_writes_the_work_and_records_the_commit_of_the_branch(self):
        self.write_work()
        work = self.card()["work"]
        self.assertEqual((work["branch"], work["target"], work["worktree"]), ("feat", "main", self.worktree))
        self.assertEqual(work["tip"], git(self.project, "rev-parse", "feat").stdout.strip())

    def test_an_empty_value_clears_it_and_a_bad_branch_name_is_refused(self):
        self.write_work()
        self.board("edit", 1, "--branch", "")
        self.assertIsNone(self.card()["work"]["branch"])
        r = self.board("edit", 1, "--branch=--force", ok=False)
        self.assertEqual(r["error"]["code"], "bad-branch")
        self.board("edit", 1, "--target", "", "--worktree", "", "--branch", "")
        self.assertIsNone(self.card()["work"])

    def test_the_session_sees_the_work_on_its_card(self):
        self.write_work()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        self.assertIn(f"Git: branch feat into main, worktree {self.worktree}", self.agent_says())


class Accepting(Repo):
    def test_merged_pushed_and_only_caches_are_cleaned_up_and_the_card_is_done(self):
        self.write_work()
        os.makedirs(os.path.join(self.worktree, "__pycache__"))
        with open(os.path.join(self.worktree, "__pycache__", "x.pyc"), "w") as f:
            f.write("cache")
        self.merge()
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertFalse(os.path.exists(self.worktree))
        self.assertFalse(has_ref(self.project, "refs/heads/feat"))
        self.assertEqual(git(self.origin, "branch", "--list", "feat").stdout.strip(), "")
        self.assertIn("main", git(self.origin, "branch", "--list", "main").stdout)

    def test_without_a_branch_the_user_is_asked_in_a_git_project(self):
        r = self.accept(ok=False)
        self.assertEqual(r["error"]["code"], "no-branch")
        self.assertEqual(self.column(), "review")

    def test_check_sends_a_card_without_a_branch_back_with_the_mark(self):
        self.accept("--check")
        card = self.card()
        self.assertEqual(card["column"], "executing")
        self.assertIn("find the work", card["merging"])
        self.assertIsNone(card["feedback"], "accepted is not sent back")

    def test_just_accepts_without_checking_anything(self):
        self.write_work()
        self.accept("--just")
        self.assertEqual(self.column(), "done")
        self.assertTrue(has_ref(self.project, "refs/heads/feat"))

    def test_a_card_outside_git_is_done_as_before(self):
        plain = os.path.join(self.tmp.name, "plain")
        os.makedirs(plain)
        self.board("add", "Not in git", "--column", "review", "--project", plain)
        self.board("accept", 2)
        self.assertEqual(self.card(2)["column"], "done")
        self.board("add", "No folder", "--column", "review")
        self.board("accept", 3)
        self.assertEqual(self.card(3)["column"], "done")

    def test_unmerged_work_goes_back_to_executing_with_the_reason_and_nothing_is_deleted(self):
        self.write_work()
        self.accept()
        card = self.card()
        self.assertEqual(card["column"], "executing")
        self.assertIn("feat isn't merged into main", card["merging"])
        self.assertTrue(os.path.exists(self.worktree))
        self.assertTrue(has_ref(self.project, "refs/heads/feat"))

    def test_the_target_on_origin_must_have_the_commits(self):
        self.write_work()
        self.merge(push_target=False, push_branch=False)
        self.accept()
        self.assertIn("main on origin doesn't have its commits", self.card()["merging"])
        self.assertEqual(self.column(), "executing")

    def test_a_target_that_is_not_on_origin_is_only_merged(self):
        git(self.project, "checkout", "-q", "-b", "dev")
        self.write_work(target="dev")
        git(self.project, "merge", "-q", "--no-ff", "feat", "-m", "merge feat")
        git(self.worktree, "push", "-q", "origin", "feat")
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertEqual(git(self.origin, "branch", "--list", "dev").stdout.strip(), "", "nothing is pushed")

    def test_committed_straight_on_the_target_and_pushed_is_done_and_nothing_is_deleted(self):
        self.commit_on_main()
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assert_main_is_kept()
        self.assertTrue(os.path.exists(os.path.join(self.project, "direct.txt")))
        self.assertTrue(os.path.exists(self.worktree))

    def test_committed_straight_on_the_target_but_not_pushed_goes_back(self):
        self.commit_on_main(push=False)
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertEqual(self.card()["merging"], "main on origin doesn't have its commits")
        self.assert_main_is_kept()

    def test_committed_straight_on_a_target_that_is_not_on_origin_is_done(self):
        git(self.project, "checkout", "-q", "-b", "dev")
        self.write_work(branch="dev", target="dev")
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertTrue(has_ref(self.project, "refs/heads/dev"))

    def test_the_target_in_a_linked_worktree_is_done_and_the_folder_and_its_new_files_are_kept(self):
        git(self.project, "checkout", "-q", "-b", "other")
        tree = os.path.join(self.tmp.name, "main-tree")
        git(self.project, "worktree", "add", "-q", tree, "main")
        self.commit_on_main(folder=tree)
        with open(os.path.join(tree, "notes.md"), "w") as f:
            f.write("not committed\n")
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertTrue(os.path.exists(os.path.join(tree, "notes.md")))
        self.assert_main_is_kept()

    def test_a_session_on_the_target_is_told_to_push_and_to_delete_nothing(self):
        self.commit_on_main(push=False)
        self.accept()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        out = self.agent_says()
        self.assertIn("The user accepted this card", out)
        self.assertIn("committed straight on main", out)
        self.assertIn("git push origin main", out)
        for command in ("branch -D", "push origin --delete", "worktree remove"):
            self.assertNotIn(command, out)

    def test_main_as_the_branch_of_another_target_is_done_and_main_is_kept(self):
        self.target_dev()
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assert_main_is_kept()
        self.assertTrue(os.path.exists(os.path.join(self.project, "app.txt")))

    def test_main_as_the_branch_in_a_linked_worktree_keeps_the_folder_and_its_new_files(self):
        git(self.project, "checkout", "-q", "-b", "other")
        tree = os.path.join(self.tmp.name, "main-tree")
        git(self.project, "worktree", "add", "-q", tree, "main")
        with open(os.path.join(tree, "notes.md"), "w") as f:
            f.write("not committed\n")
        self.target_dev(folder=tree)
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertTrue(os.path.exists(os.path.join(tree, "notes.md")))
        self.assert_main_is_kept()

    def test_a_default_branch_with_another_name_is_kept(self):
        git(self.project, "branch", "trunk", "main")
        git(self.project, "push", "-q", "origin", "trunk")
        git(self.project, "remote", "set-head", "origin", "trunk")
        self.target_dev(branch="trunk")
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertTrue(has_ref(self.project, "refs/heads/trunk"))
        self.assert_on_origin("trunk")

    def test_a_feature_branch_checked_out_in_the_main_checkout_is_kept(self):
        git(self.project, "checkout", "-q", "-b", "topic")
        self.commit(self.project)
        git(self.project, "push", "-q", "origin", "topic")
        self.target_dev(branch="topic")
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertTrue(has_ref(self.project, "refs/heads/topic"))
        self.assert_on_origin("topic")

    def test_a_kept_branch_that_is_not_merged_goes_back_and_its_session_is_told_to_delete_nothing(self):
        self.commit(self.project)
        self.target_dev(merged=False)
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertEqual(self.card()["merging"], "main isn't merged into dev")
        self.assert_main_is_kept()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        out = self.agent_says()
        self.assertIn("The user accepted this card", out)
        self.assertIn("Merge main into dev with a merge commit", out)
        self.assertIn("git push origin dev", out)
        for command in ("branch -D", "push origin --delete", "worktree remove"):
            self.assertNotIn(command, out)

    def test_a_kept_branch_needs_its_target_on_origin_to_have_its_commits(self):
        self.commit(self.project)
        self.target_dev(merged=False)
        git(self.project, "branch", "-f", "dev", "main")
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertEqual(self.card()["merging"], "dev on origin doesn't have its commits")

    def test_uncommitted_changes_go_back_and_are_kept(self):
        self.write_work()
        self.merge()
        with open(os.path.join(self.worktree, "feature.txt"), "a") as f:
            f.write("unsaved\n")
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertIn("uncommitted or new files", self.card()["merging"])
        self.assertTrue(os.path.exists(os.path.join(self.worktree, "feature.txt")))

    def test_a_new_file_that_git_does_not_track_is_not_deleted_and_goes_back(self):
        self.write_work()
        self.merge()
        with open(os.path.join(self.worktree, "notes.md"), "w") as f:
            f.write("not committed\n")
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertIn("uncommitted or new files", self.card()["merging"])
        self.assertIn("notes.md", self.card()["merging"])
        self.assertTrue(os.path.exists(os.path.join(self.worktree, "notes.md")))

    def test_an_ignored_file_that_is_not_a_cache_is_asked_about_and_kept(self):
        self.write_work()
        self.merge()
        with open(os.path.join(self.project, ".git", "info", "exclude"), "a") as f:
            f.write("results.json\n")
        with open(os.path.join(self.worktree, "results.json"), "w") as f:
            f.write("{}\n")
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertIn("files git doesn't track", self.card()["merging"])
        self.assertTrue(os.path.exists(os.path.join(self.worktree, "results.json")))

    def test_the_lock_of_a_claude_session_does_not_keep_merged_work(self):
        self.write_work()
        self.merge()
        git(self.project, "worktree", "lock", "--reason", "claude session feat (pid 1 start 2)", self.worktree)
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertFalse(os.path.exists(self.worktree))
        self.assertFalse(has_ref(self.project, "refs/heads/feat"))

    def test_the_lock_of_a_claude_session_does_not_let_unmerged_work_or_files_go(self):
        self.write_work()
        self.merge()
        with open(os.path.join(self.worktree, "notes.txt"), "w") as f:
            f.write("mine")
        git(self.project, "worktree", "lock", "--reason", "claude session feat (pid 1 start 2)", self.worktree)
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertTrue(os.path.exists(os.path.join(self.worktree, "notes.txt")))

    def test_any_other_lock_is_respected_and_nothing_is_deleted(self):
        self.write_work()
        self.merge()
        for reason in (["--reason", "keep this"], []):
            git(self.project, "worktree", "lock", *reason, self.worktree)
            r = self.accept(ok=False)
            self.assertEqual(r["error"]["code"], "locked")
            self.assertIn(reason[1] if reason else "no reason given", r["error"]["message"])
            self.assertEqual(self.column(), "review")
            self.assertTrue(os.path.exists(self.worktree))
            self.assertTrue(has_ref(self.project, "refs/heads/feat"))
            self.assertNotEqual(git(self.origin, "branch", "--list", "feat").stdout.strip(), "")
            git(self.project, "worktree", "unlock", self.worktree)

    def test_a_failed_delete_on_origin_changes_nothing(self):
        self.write_work()
        self.merge()
        shutil.rmtree(self.origin)
        os.makedirs(self.origin)  # not a repository: the delete on it fails
        r = self.accept(ok=False)
        self.assertEqual(r["error"]["code"], "push-failed")
        self.assertEqual(self.column(), "review")
        self.assertTrue(os.path.exists(self.worktree))
        self.assertTrue(has_ref(self.project, "refs/heads/feat"))

    def test_a_branch_that_is_gone_is_judged_by_the_commit_recorded_on_the_card(self):
        self.write_work()
        self.merge()
        git(self.project, "worktree", "remove", "--force", self.worktree)
        git(self.project, "branch", "-D", "feat")
        git(self.project, "push", "-q", "origin", "--delete", "feat")
        self.accept()
        self.assertEqual(self.column(), "done")

    def test_the_session_is_told_to_merge_and_why_it_is_back(self):
        self.write_work()
        self.accept()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        out = self.agent_says()
        self.assertIn("The user accepted this card", out)
        self.assertIn("Why it is back here: feat isn't merged into main", out)
        self.assertIn("Merge feat into main with a merge commit. Never rebase, squash or force-push.", out)
        self.assertIn("git push origin --delete feat", out)
        self.assertIn("git worktree remove " + self.worktree, out)

    def test_a_move_by_the_user_takes_the_mark_away_and_a_drag_to_done_accepts_as_it_is(self):
        self.write_work()
        self.accept()
        self.assertIsNotNone(self.card()["merging"])
        self.board("move", 1, "tasks")
        self.assertIsNone(self.card()["merging"])
        self.board("move", 1, "review")
        self.board("move", 1, "done")
        self.assertEqual(self.column(), "done")
        self.assertIsNone(self.card()["merging"])


class Hooked(Repo):
    def back_with_the_mark(self):
        """The card is back in Executing with the mark, and its session is linked."""
        self.write_work()
        self.accept()
        self.board("link", 1, "--terminal", "t1", "--session", A)

    def hook(self, event):
        r = self.run_kanban(["hook"], json.dumps({"session_id": A, **event}), CLAUDECODE="1", HC_TERMINAL_ID="t1")
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "", ""))
        self.assertFalse(os.path.exists(os.path.join(self.boards, ".hook-error")))
        return self.card()

    def test_a_stop_after_the_clean_up_takes_the_card_to_done_by_itself(self):
        self.back_with_the_mark()
        self.merge()
        git(self.project, "worktree", "remove", "--force", self.worktree)
        git(self.project, "branch", "-D", "feat")
        git(self.project, "push", "-q", "origin", "--delete", "feat")
        card = self.hook(STOP)
        self.assertEqual(card["column"], "done")
        self.assertEqual(card["history"][-1]["by"], "hook")
        self.assertIsNone(card["merging"])

    def test_work_on_the_target_that_is_pushed_after_the_accept_is_done_at_the_stop(self):
        self.commit_on_main(push=False)
        self.accept()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        git(self.project, "push", "-q", "origin", "main")
        card = self.hook(STOP)
        self.assertEqual(card["column"], "done")
        self.assertIsNone(card["merging"])
        self.assert_main_is_kept()

    def test_work_on_the_target_that_is_still_not_pushed_is_stuck(self):
        self.commit_on_main(push=False)
        self.accept()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        self.assertEqual(self.hook(STOP)["column"], "stuck")

    def test_a_kept_branch_is_done_at_the_stop_only_once_it_is_merged_and_pushed(self):
        self.commit(self.project)
        self.target_dev(merged=False)
        self.accept()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        git(self.project, "branch", "-f", "dev", "main")
        self.assertEqual(self.hook(STOP)["column"], "stuck")
        git(self.project, "push", "-q", "origin", "dev")
        self.hook({"hook_event_name": "UserPromptSubmit"})
        card = self.hook(STOP)
        self.assertEqual(card["column"], "done")
        self.assertIsNone(card["merging"])
        self.assert_main_is_kept()

    def test_a_stop_with_the_work_still_there_is_stuck_with_the_last_message(self):
        self.back_with_the_mark()
        self.merge()
        card = self.hook(STOP)
        self.assertEqual(card["column"], "stuck")
        self.assertEqual(card["stuck"], "the work is done")
        self.assertIsNotNone(card["merging"], "the mark stays until the work is done or the user moves it")

    def test_a_stop_without_a_message_still_says_why(self):
        self.back_with_the_mark()
        card = self.hook({"hook_event_name": "Stop"})
        self.assertEqual(card["column"], "stuck")
        self.assertEqual(card["stuck"], "Stopped before the work was merged, pushed and cleaned up.")

    def test_a_question_keeps_the_mark_and_a_reply_goes_on_with_it(self):
        self.back_with_the_mark()
        card = self.hook({"hook_event_name": "PreToolUse", "tool_name": "AskUserQuestion",
                          "tool_input": {"questions": [{"question": "Push to origin?"}]}})
        self.assertEqual(card["column"], "stuck")
        self.assertIsNotNone(card["merging"])
        card = self.hook({"hook_event_name": "UserPromptSubmit"})
        self.assertEqual(card["column"], "executing")
        self.assertIsNotNone(card["merging"])

    def test_a_card_with_no_branch_written_is_not_done_by_a_stop(self):
        self.board("add", "Nothing written", "--column", "review", "--project", self.project)
        self.board("accept", 2, "--check")
        self.board("link", 2, "--terminal", "t1", "--session", A)
        self.hook(STOP)
        self.assertEqual(self.card(2)["column"], "stuck")


if __name__ == "__main__":
    unittest.main()
