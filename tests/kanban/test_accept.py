"""Accept of a card: the work's branch, its merge into the target, the clean-up, and the hook's answer.

Each test makes real git repositories: a clone with a bare folder as its origin, a worktree of the
card's branch, and the card's board in a temporary home.

    python3 -I -m unittest discover -s tests/kanban
"""
import fcntl
import json
import os
import shutil
import subprocess
import time
import unittest
from unittest import mock

from test_kanban import A, Case, kanban

GIT_ENV = {"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull, "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}
IDENTITY = {f"GIT_{who}_{what}": value for who in ("AUTHOR", "COMMITTER") for what, value in (("NAME", "test"), ("EMAIL", "test@example.com"))}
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

    def env(self, **extra):
        """The command merges by itself, so its git needs an identity; the user's own settings stay out."""
        return super().env(**{"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull, **IDENTITY, **extra})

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

    def accept_unmerged(self):
        """Accept while a new file in the worktree keeps it from merging, so a session has to do it."""
        path = os.path.join(self.worktree, "in-the-way.txt")
        self.write(path, "")
        self.accept()
        os.unlink(path)

    def write(self, path, text):
        with open(path, "w") as f:
            f.write(text)

    def read(self, *path):
        with open(os.path.join(*path)) as f:
            return f.read()

    def hook_of(self, repo, name, line):
        """A git hook, such as one of origin that refuses every push."""
        path = os.path.join(repo, "hooks", name)
        self.write(path, f"#!/bin/sh\n{line}\n")
        os.chmod(path, 0o755)

    def someone_else(self):
        """Another clone of origin, whose pushes this project hasn't fetched."""
        other = os.path.join(self.tmp.name, "other")
        if not os.path.isdir(other):
            subprocess.run(["git", "clone", "-q", "-b", "main", self.origin, other], check=True, env=GIT_ENV)
        return other

    def origin_moves_on(self, name="more.txt", branch="main"):
        """Somebody pushes a commit to origin; returns it."""
        other = self.someone_else()
        self.commit(other, name)
        git(other, "push", "-q", "origin", f"HEAD:{branch}")
        return self.sha("HEAD", other)

    def merged_on_origin(self, into="main"):
        """feat is merged on origin only, as by a pull request; returns the merge."""
        git(self.worktree, "push", "-q", "origin", "feat")
        other = self.someone_else()
        git(other, "fetch", "-q", "origin")
        git(other, "checkout", "-q", "-B", into, f"origin/{into}")
        git(other, "merge", "-q", "--no-ff", "origin/feat", "-m", "Merge pull request #1")
        git(other, "push", "-q", "origin", into)
        return self.sha(into, other)

    def spying(self, *skip):
        """Notes what the command asks git, in self.asked; the subcommands in `skip` do nothing."""
        real, self.asked = kanban.git, []

        def spy(folder, *args, **more):
            self.asked.append(args)
            return subprocess.CompletedProcess(args, 0, "", "") if args[0] in skip else real(folder, *args, **more)

        return mock.patch.object(kanban, "git", spy)

    def fetches(self):
        return [args for args in self.asked if args[0] == "fetch"]

    def refuse_pushes(self):
        self.hook_of(self.origin, "pre-receive", "echo 'main is protected' >&2; exit 1")

    def sha(self, ref, folder=None):
        return git(folder or self.project, "rev-parse", ref).stdout.strip()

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

    def test_unmerged_work_that_may_not_be_merged_goes_back_with_the_reason_and_nothing_is_deleted(self):
        self.write_work()
        before = self.sha("main")
        self.write(os.path.join(self.worktree, "notes.md"), "not committed\n")
        self.accept()
        card = self.card()
        self.assertEqual(card["column"], "executing")
        self.assertIn("feat isn't merged into main", card["merging"])
        self.assertIn("uncommitted or new files", card["merging"])
        self.assertEqual(self.sha("main"), before)
        self.assertTrue(os.path.exists(os.path.join(self.worktree, "notes.md")))
        self.assertTrue(has_ref(self.project, "refs/heads/feat"))

    def test_work_that_is_merged_but_not_pushed_is_only_pushed(self):
        self.write_work()
        self.merge(push_target=False, push_branch=False)
        merged = self.sha("main")
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertEqual((self.sha("main"), self.sha("main", self.origin)), (merged, merged))

    def test_commits_that_only_origin_has_of_the_branch_are_never_deleted(self):
        self.write_work()
        self.merge()
        self.commit(self.worktree, "theirs.txt")
        git(self.worktree, "push", "-q", "origin", "feat")
        theirs = self.sha("feat", self.origin)
        git(self.worktree, "reset", "-q", "--hard", "HEAD~1")
        self.accept()
        self.assertEqual(self.card()["column"], "executing")
        self.assertIn("origin has commits of feat that aren't in main", self.card()["merging"])
        self.assertEqual(self.sha("feat", self.origin), theirs)

    def pushed_since_the_last_fetch(self):
        """The work is merged, and then somebody pushes a commit to its branch; returns that commit."""
        self.write_work()
        self.merge()
        git(self.someone_else(), "checkout", "-q", "feat")
        return self.origin_moves_on("theirs.txt", branch="feat")

    def test_a_commit_pushed_since_the_last_fetch_is_seen_and_goes_back(self):
        theirs = self.pushed_since_the_last_fetch()
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertIn("origin has commits of feat that aren't in main", self.card()["merging"])
        self.assertEqual(self.sha("feat", self.origin), theirs)
        self.assertTrue(has_ref(self.project, "refs/heads/feat"))

    def test_a_commit_pushed_after_the_fetch_refuses_the_delete(self):
        theirs = self.pushed_since_the_last_fetch()
        with self.spying("fetch"):
            r = self.accept(ok=False)
        self.assertEqual(len(self.fetches()), 1)
        self.assertEqual(r["error"]["code"], "push-failed")
        self.assertEqual(self.column(), "review")
        self.assertEqual(self.sha("feat", self.origin), theirs)
        self.assertTrue(has_ref(self.project, "refs/heads/feat"))

    def test_a_branch_already_deleted_on_origin_is_cleaned_up_here(self):
        self.write_work()
        self.merge()
        git(self.origin, "update-ref", "-d", "refs/heads/feat")
        self.accept()
        self.assertEqual(self.card()["column"], "done")
        self.assertFalse(has_ref(self.project, "refs/heads/feat"))
        self.assertFalse(has_ref(self.project, "refs/remotes/origin/feat"))

    def test_the_clean_up_doesnt_hold_the_boards_lock(self):
        self.write_work()
        self.merge()
        real, free = kanban.git, []

        def spy(folder, *args, **more):
            if args[0] == "push" or args[:2] in (("worktree", "remove"), ("branch", "-D")):
                with open(os.path.join(self.boards, ".lock"), "a") as f:
                    try:
                        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        free.append(True)
                    except BlockingIOError:
                        free.append(False)
            return real(folder, *args, **more)

        with mock.patch.object(kanban, "git", spy):
            self.accept()
        self.assertEqual(free, [True] * 3)
        self.assertEqual(self.card()["column"], "done")
        self.assertFalse(has_ref(self.project, "refs/heads/feat"))

    def test_a_card_that_names_the_worktree_as_its_project_is_cleaned_up(self):
        self.write_work()
        self.merge()
        self.board("edit", 1, "--project", self.worktree)
        self.accept()
        self.assertEqual(self.card()["column"], "done")
        self.assertFalse(has_ref(self.project, "refs/heads/feat"))
        self.assertFalse(os.path.exists(self.worktree))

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

    def test_committed_straight_on_the_target_is_pushed_and_nothing_is_deleted(self):
        self.commit_on_main(push=False)
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertEqual(self.sha("main"), self.sha("main", self.origin))
        self.assert_main_is_kept()
        self.assertTrue(os.path.exists(self.worktree))

    def test_committed_straight_on_the_target_goes_back_when_the_push_is_refused(self):
        self.commit_on_main(push=False)
        self.refuse_pushes()
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertIn("main on origin doesn't have its commits. Accept couldn't do it by itself: git couldn't push main", self.card()["merging"])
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
        self.refuse_pushes()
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
        self.assertIn("main isn't merged into dev. Accept couldn't do it by itself: main is a branch that stays", self.card()["merging"])
        self.assert_main_is_kept()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        out = self.agent_says()
        self.assertIn("The user accepted this card", out)
        self.assertIn("Merge main into dev with a merge commit", out)
        self.assertIn("git push origin dev", out)
        for command in ("branch -D", "push origin --delete", "worktree remove"):
            self.assertNotIn(command, out)

    def test_a_kept_branch_that_is_merged_only_has_its_target_pushed(self):
        self.commit(self.project)
        self.target_dev(merged=False)
        git(self.project, "branch", "-f", "dev", "main")
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertEqual(self.sha("dev", self.origin), self.sha("main"))
        self.assert_main_is_kept()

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
        self.accept_unmerged()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        out = self.agent_says()
        self.assertIn("The user accepted this card", out)
        self.assertIn("Why it is back here: feat isn't merged into main", out)
        self.assertIn("Merge feat into main with a merge commit. Never rebase, squash or force-push.", out)
        self.assertIn("git push origin --delete feat", out)
        self.assertIn("git worktree remove " + self.worktree, out)
        self.assertIn(f"from the project's main checkout ({self.project}), not from the worktree", out)
        self.assertIn("read the description and the result", out)
        self.assertIn(f"git -C {self.worktree} status", out)

    def test_a_move_by_the_user_takes_the_mark_away_and_a_drag_to_done_accepts_as_it_is(self):
        self.write_work()
        self.accept_unmerged()
        self.assertIsNotNone(self.card()["merging"])
        self.board("move", 1, "tasks")
        self.assertIsNone(self.card()["merging"])
        self.board("move", 1, "review")
        self.board("move", 1, "done")
        self.assertEqual(self.column(), "done")
        self.assertIsNone(self.card()["merging"])


class Merging(Repo):
    """Accept merges and pushes by itself, or leaves everything as it was and says why."""

    def setUp(self):
        super().setUp()
        self.write_work()
        self.before = self.sha("main")

    def assert_merged(self):
        self.assertEqual((self.column(), self.card()["merging"]), ("done", None))
        self.assertEqual(git(self.project, "log", "-1", "--format=%s %P", "main").stdout.strip(), f"Merge branch 'feat' {self.before} {self.feat}")
        self.assertFalse(has_ref(self.project, "refs/heads/feat"))
        self.assertFalse(os.path.exists(self.worktree))

    def merges(self):
        self.feat = self.sha("feat")
        self.accept()
        self.assert_merged()

    def goes_back(self, why, main=None):
        """The card is back with the reason, and neither main, nor the branch, nor a merge is left changed."""
        feat = self.sha("feat")
        self.accept()
        card = self.card()
        self.assertEqual(card["column"], "executing")
        self.assertIn("feat isn't merged into main", card["merging"])
        self.assertIn(why, card["merging"])
        self.assertEqual((self.sha("main"), self.sha("feat")), (main or self.before, feat))
        self.assertTrue(os.path.exists(self.worktree))

    def merge_head(self, folder=None):
        return has_ref(folder or self.project, "MERGE_HEAD")

    def test_it_merges_with_a_merge_commit_pushes_and_cleans_up(self):
        git(self.worktree, "push", "-q", "origin", "feat")
        self.merges()
        self.assertEqual(self.sha("main", self.origin), self.sha("main"))
        self.assertEqual(git(self.origin, "branch", "--list", "feat").stdout.strip(), "")
        self.assertEqual(self.read(self.project, "feature.txt"), "feature\n")

    def test_without_an_origin_it_only_merges(self):
        git(self.project, "remote", "remove", "origin")
        self.merges()

    def test_a_target_that_is_not_on_origin_is_merged_and_not_pushed(self):
        git(self.project, "checkout", "-q", "-b", "dev")
        self.write_work(target="dev")
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertTrue(os.path.exists(os.path.join(self.project, "feature.txt")))
        self.assertEqual(git(self.origin, "branch", "--list", "dev").stdout.strip(), "")
        self.assertEqual(self.sha("main"), self.before)

    def test_a_refused_push_keeps_the_merge_and_says_why(self):
        self.refuse_pushes()
        self.accept()
        card = self.card()
        self.assertEqual(card["column"], "executing")
        self.assertIn("main on origin doesn't have its commits. Accept couldn't do it by itself: it is merged here, but git couldn't push main", card["merging"])
        self.assertIn("main is protected", card["merging"])
        self.assertTrue(os.path.exists(os.path.join(self.project, "feature.txt")))
        self.assertEqual(self.sha("main", self.origin), self.before)
        self.assertTrue(has_ref(self.project, "refs/heads/feat"))
        self.assertTrue(os.path.exists(self.worktree))

    def test_an_origin_that_is_ahead_is_not_overwritten(self):
        self.before = self.origin_moves_on()  # the merge is made on top of it
        self.merges()
        self.assertEqual(self.sha("main", self.origin), self.sha("main"))
        self.assertEqual(self.read(self.project, "more.txt"), "more\n")
        self.assertEqual(self.read(self.project, "feature.txt"), "feature\n")

    def test_a_conflict_goes_back_before_any_file_is_touched(self):
        self.commit(self.project, "feature.txt")
        self.before = self.sha("main")
        self.goes_back("it conflicts with main in feature.txt")
        self.assertFalse(self.merge_head())
        self.assertEqual(self.read(self.project, "feature.txt"), "more\n")
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, "")

    def test_local_changes_that_are_not_in_the_way_stay(self):
        self.write(os.path.join(self.project, "app.txt"), "mine\n")
        self.write(os.path.join(self.project, "new.txt"), "mine\n")
        self.merges()
        self.assertEqual(self.read(self.project, "app.txt"), "mine\n")
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, " M app.txt\n?? new.txt\n")

    def test_local_changes_in_the_way_go_back_and_stay(self):
        self.write(os.path.join(self.worktree, "app.txt"), "two\n")
        git(self.worktree, "commit", "-q", "-a", "-m", "app")
        self.write(os.path.join(self.project, "app.txt"), "mine\n")
        git(self.project, "config", "merge.autostash", "true")
        self.goes_back("git couldn't merge in " + self.project)
        self.assertEqual(self.read(self.project, "app.txt"), "mine\n")
        self.assertEqual(git(self.project, "stash", "list").stdout, "")
        self.assertFalse(self.merge_head())

    def test_staged_changes_go_back_and_stay_staged(self):
        self.write(os.path.join(self.project, "app.txt"), "mine\n")
        git(self.project, "add", "app.txt")
        self.goes_back("git couldn't merge in " + self.project)
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, "M  app.txt\n")

    def test_a_new_or_an_ignored_file_in_the_way_is_not_overwritten(self):
        self.write(os.path.join(self.project, "feature.txt"), "mine\n")
        self.goes_back(f"files in {self.project} are in the way: feature.txt")
        self.board("move", 1, "review")
        with open(os.path.join(self.project, ".git", "info", "exclude"), "a") as f:
            f.write("feature.txt\n")
        self.goes_back(f"files in {self.project} are in the way: feature.txt")
        self.assertEqual(self.read(self.project, "feature.txt"), "mine\n")

    def test_an_ignored_file_where_the_merge_needs_a_folder_is_not_overwritten(self):
        os.makedirs(os.path.join(self.worktree, "out", "deep"))
        self.commit(self.worktree, "out/deep/x.txt")
        with open(os.path.join(self.project, ".git", "info", "exclude"), "a") as f:
            f.write("/out\n")
        self.write(os.path.join(self.project, "out"), "mine\n")
        self.goes_back("are in the way: out/deep/x.txt")
        self.assertEqual(self.read(self.project, "out"), "mine\n")

    def test_a_merge_under_way_in_the_folder_of_the_target_is_left_alone(self):
        git(self.project, "branch", "topic", "main")
        git(self.project, "checkout", "-q", "topic")
        self.commit(self.project, "topic.txt")
        git(self.project, "checkout", "-q", "main")
        git(self.project, "merge", "-q", "--no-ff", "--no-commit", "topic")
        theirs = self.sha("MERGE_HEAD")
        self.goes_back("a merge is under way in " + self.project)
        self.assertEqual(self.sha("MERGE_HEAD"), theirs)

    def test_a_rebase_under_way_in_the_worktree_of_the_work_is_not_merged(self):
        self.commit(self.worktree)
        git(self.worktree, "-c", "sequence.editor=sed -i 1s/pick/edit/", "rebase", "-q", "-i", "--force-rebase", "main")
        self.goes_back("a rebase is under way in " + self.worktree)

    def test_a_merge_that_a_hook_refuses_is_taken_back(self):
        self.hook_of(os.path.join(self.project, ".git"), "commit-msg", "echo 'no ticket' >&2; exit 1")
        self.write(os.path.join(self.project, "app.txt"), "mine\n")
        self.goes_back("no ticket")
        self.assertFalse(self.merge_head())
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, " M app.txt\n")

    def test_a_merge_that_takes_too_long_is_ended_and_taken_back(self):
        ended = os.path.join(self.tmp.name, "ended")
        self.hook_of(os.path.join(self.project, ".git"), "commit-msg", f"sleep 4; touch {ended}")
        with mock.patch.object(kanban, "MERGE_TIMEOUT", 1):
            self.goes_back("git merge took longer than 1 seconds")
        self.assertFalse(self.merge_head())
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, "")
        time.sleep(4)
        self.assertFalse(os.path.exists(ended), "its hook was ended too")

    def test_the_target_in_a_linked_worktree_is_merged_there(self):
        git(self.project, "checkout", "-q", "-b", "other")
        tree = os.path.join(self.tmp.name, "main-tree")
        git(self.project, "worktree", "add", "-q", tree, "main")
        self.merges()
        self.assertTrue(os.path.exists(os.path.join(tree, "feature.txt")))
        self.assertFalse(os.path.exists(os.path.join(self.project, "feature.txt")))
        self.assertEqual(git(self.project, "symbolic-ref", "--short", "HEAD").stdout.strip(), "other")

    def test_a_target_that_is_checked_out_nowhere_goes_back(self):
        git(self.project, "checkout", "-q", "-b", "other")
        self.goes_back("main is checked out in no folder")
        self.assertEqual(git(self.project, "symbolic-ref", "--short", "HEAD").stdout.strip(), "other")

    def test_leftover_files_in_the_worktree_are_not_merged_around(self):
        with open(os.path.join(self.project, ".git", "info", "exclude"), "a") as f:
            f.write("results.json\n")
        self.write(os.path.join(self.worktree, "results.json"), "{}\n")
        self.goes_back("files git doesn't track")
        self.assertNotIn("by itself", self.card()["merging"], "nothing was tried")

    def test_the_types_that_herdr_writes_into_a_mod_count_as_a_cache_and_others_do_not(self):
        with open(os.path.join(self.project, ".git", "info", "exclude"), "a") as f:
            f.write("*.d.ts\n")
        os.makedirs(os.path.join(self.worktree, "mods", "kanban"))
        self.commit(self.worktree, "mods/kanban/main.js")
        self.write(os.path.join(self.worktree, "mods", "kanban", "mine.d.ts"), "")
        self.goes_back("mine.d.ts")
        os.unlink(os.path.join(self.worktree, "mods", "kanban", "mine.d.ts"))
        self.board("move", 1, "review")
        self.write(os.path.join(self.worktree, "mods", "kanban", "gpui-kit.d.ts"), "// Auto-generated")
        self.merges()

    def test_a_locked_worktree_is_not_merged_unless_the_lock_is_claudes(self):
        git(self.project, "worktree", "lock", "--reason", "keep this", self.worktree)
        self.goes_back(f"its worktree {self.worktree} is locked (keep this)")
        self.board("move", 1, "review")
        git(self.project, "worktree", "unlock", self.worktree)
        git(self.project, "worktree", "lock", "--reason", "claude session feat (pid 1 start 2)", self.worktree)
        self.merges()

    def test_a_target_that_is_not_there_goes_back(self):
        self.write_work(target="gone")
        self.accept()
        self.assertEqual((self.column(), self.card()["merging"]), ("executing", "the target branch gone isn't there"))

    def test_a_git_that_cannot_try_a_merge_leaves_it_to_a_session(self):
        real = kanban.git
        old = lambda folder, *args, **more: (subprocess.CompletedProcess(args, 129, "", "usage: git merge-tree") if args[0] == "merge-tree"
                                             else real(folder, *args, **more))
        with mock.patch.object(kanban, "git", old):
            self.goes_back("git couldn't try the merge: usage: git merge-tree")

    def test_just_merges_nothing(self):
        self.accept("--just")
        self.assertEqual((self.column(), self.sha("main")), ("done", self.before))

    def test_a_card_that_is_not_in_review_is_refused_before_anything_is_merged(self):
        self.board("move", 1, "tasks")
        self.assertEqual(self.accept(ok=False)["error"]["code"], "wrong-column")
        self.assertEqual(self.sha("main"), self.before)

    def test_the_board_is_not_locked_while_it_merges(self):
        """A hook of a session waits for that lock, and has ten seconds."""
        real, free = kanban.git, []

        def git_(folder, *args, **more):
            if args[0] in ("merge", "push") and "--delete" not in args:
                with open(os.path.join(self.boards, ".lock"), "a") as f:
                    fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)  # raises when it is held
                free.append(args[0])
            return real(folder, *args, **more)

        with mock.patch.object(kanban, "git", git_):
            self.merges()
        self.assertEqual(free, ["merge", "push"])

    def test_a_password_in_an_address_does_not_get_on_the_card(self):
        r = subprocess.CompletedProcess([], 1, "", "To https://me:secret@host/x\nhint: pull first\nfatal: can't read 'https://me:secret@host/x'\n")
        self.assertEqual(kanban.git_says(r), "fatal: can't read 'https://host/x'")


class Fetching(Repo):
    """Accept fetches first: it judges the work by what origin has now, and brings the target up to date."""

    def setUp(self):
        super().setUp()
        self.write_work()
        self.before = self.sha("main")

    def exclude(self, line):
        with open(os.path.join(self.project, ".git", "info", "exclude"), "a") as f:
            f.write(line + "\n")

    def assert_done_with(self, main):
        """Done with main at a commit that somebody else made: nothing was merged here."""
        self.assertEqual((self.column(), self.card()["merging"]), ("done", None))
        self.assertEqual((self.sha("main"), self.sha("main", self.origin)), (main, main))
        self.assertFalse(has_ref(self.project, "refs/heads/feat"))
        self.assertFalse(has_ref(self.project, "refs/remotes/origin/feat"))
        self.assertFalse(os.path.exists(self.worktree))
        self.assertEqual(git(self.origin, "branch", "--list", "feat").stdout.strip(), "")
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, "")

    def goes_back(self, *why, main=None):
        """The card is back with the reasons, and main here, main on origin and the branch are as they were."""
        ahead, feat = self.sha("main", self.origin), self.sha("feat")
        self.accept()
        self.assertEqual(self.column(), "executing")
        for text in ("feat isn't merged into main. Accept couldn't do it by itself: ", *why):
            self.assertIn(text, self.card()["merging"])
        self.assertEqual((self.sha("main"), self.sha("main", self.origin), self.sha("feat")), (main or self.before, ahead, feat))
        self.assertTrue(os.path.exists(self.worktree))

    def test_work_merged_on_origin_only_is_not_merged_again(self):
        merged = self.merged_on_origin()
        self.accept()
        self.assert_done_with(merged)
        self.assertEqual(self.read(self.project, "feature.txt"), "feature\n")

    def test_work_merged_on_origin_whose_branch_is_deleted_there_too(self):
        merged = self.merged_on_origin()
        git(self.origin, "update-ref", "-d", "refs/heads/feat")
        self.accept()
        self.assert_done_with(merged)

    def test_work_merged_on_origin_whose_branch_is_gone_here_is_judged_by_its_commit(self):
        merged = self.merged_on_origin()
        git(self.project, "worktree", "remove", "--force", self.worktree)
        git(self.project, "branch", "-D", "feat")
        self.accept()
        self.assert_done_with(merged)

    def test_a_branch_that_stays_and_is_merged_on_origin_is_done(self):
        git(self.project, "branch", "trunk", "feat")
        git(self.project, "push", "-q", "origin", "trunk", "main:dev")
        git(self.project, "remote", "set-head", "origin", "trunk")
        git(self.project, "checkout", "-q", "-b", "dev", "main")
        merged = self.merged_on_origin(into="dev")
        self.board("edit", 1, "--branch", "trunk", "--target", "dev", "--worktree", "")
        self.accept()
        self.assertEqual(self.column(), "done")
        self.assertEqual(self.sha("dev"), merged)
        self.assertTrue(has_ref(self.project, "refs/heads/trunk"))
        self.assert_on_origin("trunk")

    def test_the_target_in_a_linked_worktree_is_brought_up_to_date_there(self):
        git(self.project, "checkout", "-q", "-b", "other")
        tree = os.path.join(self.tmp.name, "main-tree")
        git(self.project, "worktree", "add", "-q", tree, "main")
        merged = self.merged_on_origin()
        self.accept()
        self.assert_done_with(merged)
        self.assertTrue(os.path.exists(os.path.join(tree, "feature.txt")))
        self.assertFalse(os.path.exists(os.path.join(self.project, "feature.txt")))

    def test_local_changes_that_are_not_in_the_way_stay(self):
        merged = self.merged_on_origin()
        self.write(os.path.join(self.project, "app.txt"), "mine\n")
        git(self.project, "add", "app.txt")
        self.accept()
        self.assertEqual((self.column(), self.sha("main")), ("done", merged))
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, "M  app.txt\n")

    def test_a_conflict_with_what_origin_has_goes_back_with_main_up_to_date(self):
        ahead = self.origin_moves_on("feature.txt")
        self.goes_back("it conflicts with main in feature.txt", main=ahead)
        self.assertFalse(has_ref(self.project, "MERGE_HEAD"))
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, "")

    def test_a_target_that_went_both_ways_is_left_to_a_session(self):
        for merged_there in (False, True):
            with self.subTest(merged_there=merged_there):
                if merged_there:
                    self.board("move", 1, "review")
                    self.merged_on_origin()
                else:
                    self.commit(self.project, "ours.txt")
                    self.before = self.sha("main")
                    self.origin_moves_on("theirs.txt")
                self.goes_back("main here and main on origin both have commits that the other one doesn't have")

    def test_work_merged_here_already_with_an_origin_that_is_ahead_is_refused_by_the_push(self):
        self.merge(push_target=False, push_branch=False)
        merged, ahead = self.sha("main"), self.origin_moves_on()
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertIn("Accept couldn't do it by itself: git couldn't push main", self.card()["merging"])
        self.assertEqual((self.sha("main"), self.sha("main", self.origin)), (merged, ahead))

    def test_a_new_or_an_ignored_file_in_the_way_is_not_overwritten(self):
        self.origin_moves_on("notes.txt")
        self.write(os.path.join(self.project, "notes.txt"), "mine\n")
        why = f"main is behind origin, and files in {self.project} are in the way: notes.txt"
        self.goes_back(why)
        self.board("move", 1, "review")
        self.exclude("notes.txt")
        self.goes_back(why)
        self.assertEqual(self.read(self.project, "notes.txt"), "mine\n")

    def test_a_changed_file_in_the_way_stays_and_is_not_stashed(self):
        other = self.someone_else()
        self.write(os.path.join(other, "app.txt"), "two\n")
        git(other, "commit", "-q", "-a", "-m", "app")
        git(other, "push", "-q", "origin", "main")
        self.write(os.path.join(self.project, "app.txt"), "mine\n")
        git(self.project, "config", "merge.autostash", "true")
        self.goes_back(f"main is behind origin, and git couldn't fast-forward it in {self.project}")
        self.assertEqual(self.read(self.project, "app.txt"), "mine\n")
        self.assertEqual(git(self.project, "stash", "list").stdout, "")

    def test_a_merge_under_way_in_the_folder_of_the_target_is_left_alone(self):
        git(self.project, "branch", "topic", "main")
        git(self.project, "checkout", "-q", "topic")
        self.commit(self.project, "topic.txt")
        git(self.project, "checkout", "-q", "main")
        git(self.project, "merge", "-q", "--no-ff", "--no-commit", "topic")
        theirs = self.sha("MERGE_HEAD")
        self.merged_on_origin()
        self.goes_back(f"main is behind origin, and a merge is under way in {self.project}")
        self.assertEqual(self.sha("MERGE_HEAD"), theirs)

    def test_a_target_that_is_checked_out_nowhere_goes_back(self):
        git(self.project, "checkout", "-q", "-b", "other")
        self.merged_on_origin()
        self.goes_back("main is behind origin, and main is checked out in no folder")

    def test_a_hook_that_takes_too_long_after_the_fast_forward_does_not_hold_it(self):
        merged = self.merged_on_origin()
        self.hook_of(os.path.join(self.project, ".git"), "post-merge", "sleep 20")
        real, free = kanban.git, []

        def git_(folder, *args, **more):
            if args[0] == "merge":
                more["timeout"] = 1
            if args[:2] == ("worktree", "remove"):
                with open(os.path.join(self.boards, ".lock"), "a") as f:
                    fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)  # raises when it is held
                free.append(True)
            return real(folder, *args, **more)

        with mock.patch.object(kanban, "git", git_):
            self.accept()
        self.assertEqual(free, [True], "the clean-up went on before the board was locked")
        self.assert_done_with(merged)

    def test_without_a_network_it_goes_on_with_what_is_known(self):
        """The fetch fails; the merge is made here, and the push says that origin can't be reached."""
        feat = self.sha("feat")
        os.rename(self.origin, self.origin + ".away")
        self.accept()
        self.assertEqual(self.column(), "executing")
        self.assertIn("it is merged here, but git couldn't push main", self.card()["merging"])
        self.assertEqual(self.sha("main^2"), feat)
        os.rename(self.origin + ".away", self.origin)
        self.board("move", 1, "review")
        self.accept()
        self.assertEqual((self.column(), self.sha("main", self.origin)), ("done", self.sha("main")))

    def test_a_fetch_that_takes_too_long_is_ended_and_the_work_is_merged(self):
        slow = os.path.join(self.tmp.name, "slow-upload-pack")
        self.write(slow, "#!/bin/sh\nsleep 20\n")
        os.chmod(slow, 0o755)
        git(self.project, "config", "remote.origin.uploadpack", slow)
        started = time.monotonic()
        with mock.patch.object(kanban, "FETCH_TIMEOUT", 1):
            self.accept()
        self.assertLess(time.monotonic() - started, 15)
        self.assertEqual((self.column(), self.sha("main", self.origin)), ("done", self.sha("main")))

    def test_it_fetches_once_without_tags_and_other_refs_stay(self):
        git(self.project, "push", "-q", "origin", "main:old")
        git(self.origin, "update-ref", "-d", "refs/heads/old")
        git(self.origin, "tag", "v1", "main")
        self.origin_moves_on()
        with self.spying():
            self.accept()
        self.assertEqual(self.fetches(), [("fetch", "--no-tags", "origin")])
        self.assertEqual(self.column(), "done")
        self.assertTrue(has_ref(self.project, "refs/remotes/origin/old"))
        self.assertFalse(has_ref(self.project, "refs/tags/v1"))

    def test_the_board_is_not_locked_while_it_fetches_and_fast_forwards(self):
        merged, real, free = self.merged_on_origin(), kanban.git, []

        def git_(folder, *args, **more):
            if args[0] in ("fetch", "merge"):
                with open(os.path.join(self.boards, ".lock"), "a") as f:
                    fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)  # raises when it is held
                free.append(args[0])
            return real(folder, *args, **more)

        with mock.patch.object(kanban, "git", git_):
            self.accept()
        self.assertEqual(free, ["fetch", "merge"])
        self.assert_done_with(merged)

    def test_nothing_is_fetched_where_accept_has_nothing_to_judge(self):
        def accepts(why, *extra, ok=True):
            with self.subTest(why), self.spying():
                self.accept(*extra, ok=ok)
                self.assertEqual(self.fetches(), [])

        self.board("move", 1, "tasks")
        accepts("not in Review", ok=False)
        self.board("move", 1, "review")
        accepts("just", "--just")
        self.board("move", 1, "review")
        self.board("edit", 1, "--branch", "")
        accepts("no branch", ok=False)
        accepts("no branch, a session looks for it", "--check")
        self.board("move", 1, "review")
        self.write_work()
        git(self.project, "remote", "rename", "origin", "upstream")
        accepts("no origin")
        self.assertEqual(self.column(), "done")


class Hooked(Repo):
    def back_with_the_mark(self):
        """The card is back in Executing with the mark, and its session is linked."""
        self.write_work()
        self.accept_unmerged()
        self.board("link", 1, "--terminal", "t1", "--session", A)

    def hook(self, event):
        r = self.run_kanban(["hook"], json.dumps({"session_id": A, **event}), CLAUDECODE="1", HC_TERMINAL_ID="t1")
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "", ""))
        self.assertFalse(os.path.exists(os.path.join(self.boards, ".hook-error")))
        return self.card()

    def conflict(self):
        self.write_work()
        for folder, text in ((self.project, "theirs\n"), (self.worktree, "feature\nours\n")):
            self.write(os.path.join(folder, "feature.txt"), text)
            git(folder, "add", "feature.txt")
            git(folder, "commit", "-q", "-m", "feature.txt")
        git(self.project, "push", "-q", "origin", "main")

    def test_the_session_of_the_worktree_is_called_back_and_accept_runs_again(self):
        self.board("link", 1, "--terminal", "t1", "--session", A, "--cwd", self.worktree)
        self.conflict()
        self.accept()
        self.assertTrue(self.card()["callback"])
        self.assertIn("git merge main", self.run_kanban([], CLAUDECODE="1", HC_TERMINAL_ID="t1", CLAUDE_CODE_SESSION_ID=A).stdout)
        subprocess.run(["git", "merge", "main"], cwd=self.worktree, capture_output=True, env=self.env())
        self.write(os.path.join(self.worktree, "feature.txt"), "both\n")
        git(self.worktree, "commit", "-q", "-am", "merge main")
        self.hook(STOP)
        self.run_kanban(["launch", "sp1"])
        for _ in range(100):
            if self.column() == "done":
                break
            time.sleep(0.1)
        self.assertEqual(self.column(), "done")
        self.assertEqual(self.read(self.project, "feature.txt"), "both\n")

    def test_a_session_outside_the_worktree_is_not_called_back(self):
        self.board("link", 1, "--terminal", "t1", "--session", A, "--cwd", self.project)
        self.conflict()
        self.accept()
        self.assertFalse(self.card()["callback"])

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
        self.refuse_pushes()
        self.accept()
        self.board("link", 1, "--terminal", "t1", "--session", A)
        os.unlink(os.path.join(self.origin, "hooks", "pre-receive"))
        git(self.project, "push", "-q", "origin", "main")
        card = self.hook(STOP)
        self.assertEqual(card["column"], "done")
        self.assertIsNone(card["merging"])
        self.assert_main_is_kept()

    def test_work_on_the_target_that_is_still_not_pushed_is_stuck(self):
        self.commit_on_main(push=False)
        self.refuse_pushes()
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

    def test_a_stop_fetches_nothing(self):
        """The hook has ten seconds: work merged on origin counts once the session fetched it."""
        self.back_with_the_mark()
        self.merged_on_origin()
        with self.spying():
            card = self.hook(STOP)
        self.assertEqual(card["column"], "stuck")
        self.assertTrue(self.asked, "it did ask git")
        self.assertEqual(self.fetches(), [])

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
