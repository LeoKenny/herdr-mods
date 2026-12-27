"""Secure cards: the copies, bringing the work back, and starting in a container.
Docker is a stand-in that notes its arguments and runs Claude's stand-in here; git repositories and folders are real
ones in a temporary home.

    python3 -I -m unittest discover -s tests/kanban
"""
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import unittest
from unittest import mock

from test_accept import GIT_ENV, IDENTITY, git, has_ref
from test_github import MINE, GitHubCase
from test_kanban import A, B, SCRIPT, Case, kanban
from test_needs import Needs

DOCKER = """#!/bin/sh
printf '%s\\n' "$*" >> "$HOME/docker.log"
case "$1" in
  version) [ -e "$HOME/no-docker" ] && { echo "Cannot connect to the Docker daemon" >&2; exit 1; }; echo 29;;
  container) exit 1;;
  exec) [ -e "$HOME/claude.sh" ] && exec sh "$HOME/claude.sh";;
esac
exit 0
"""


def state(folder):
    """Everything in a folder, byte for byte: paths, kinds, modes, times and contents."""
    found = {}
    for at, folders, files in os.walk(folder):
        for name in folders + files:
            path = os.path.join(at, name)
            s = os.lstat(path)
            what = os.readlink(path) if os.path.islink(path) else None
            if os.path.isfile(path) and not os.path.islink(path):
                with open(path, "rb") as f:
                    what = hashlib.sha256(f.read()).hexdigest()
            found[os.path.relpath(path, folder)] = (s.st_mode, s.st_mtime_ns, what)
    return found


class Secure(Needs):
    """Card #1 is secure, with a git project and a plain folder. The room is used as the tab's program does."""

    def setUp(self):
        super().setUp()
        kanban.loaded.clear()
        self.project = os.path.join(self.home, "work", "project")
        self.notes = os.path.join(self.home, "work", "notes")
        os.makedirs(self.project)
        self.write(self.project, "a.txt", "one\ntwo\nthree\n")
        self.write(self.project, "b.txt", "b\n")
        self.write(self.project, ".gitignore", "secret.env\n")
        git(self.project, "init", "-q", "-b", "main")
        self.commit(self.project, "first")
        self.write(self.project, "secret.env", "key\n")
        for name, text in (("x.txt", "x1\nx2\n"), ("y.txt", "y\n"), ("sub/z.txt", "z\n"), ("sub/keep.txt", "k\n")):
            self.write(self.notes, name, text)
        os.symlink("x.txt", os.path.join(self.notes, "link"))
        self.board("add", "Risky", "--column", "tasks", "--project", self.project)
        self.board("edit", 1, "--secure", "--folder", self.notes)
        patch = mock.patch.dict(os.environ, self.env(), clear=True)
        patch.start()
        self.addCleanup(patch.stop)
        self.store = kanban.Store(self.boards, launches=False)
        self.s = kanban.secure()

    def env(self, **extra):
        return super().env(**{**IDENTITY, **extra})

    def write(self, folder, name, text):
        path = os.path.join(folder, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write(text)

    def read(self, folder, name):
        with open(os.path.join(folder, name)) as f:
            return f.read()

    def commit(self, folder, said):
        git(folder, "add", "-A")
        git(folder, "commit", "-q", "-m", said)

    def refused(self, code, does, *args, **more):
        with self.assertRaises(kanban.Refused) as e:
            does(*args, **more)
        self.assertEqual(e.exception.code, code, str(e.exception))
        return str(e.exception)

    def room(self):
        return self.s.Room("sp1", 1)

    def copy(self):
        """The copies, as a start of the work makes them. Returns those of the project and of the notes."""
        self.board("move", 1, "executing")
        board = self.store.load("sp1")
        card = kanban.find(board, 1)
        room = self.room()
        self.s.make_copies(self.store, room, board, card, lambda text: None)
        self.s.begin(self.store, room, card)
        return [c.at for c in room.folders()]

    def accept(self):
        if self.card(1)["column"] != "review":
            self.board("move", 1, "review")
        return self.s.accept(self.store, "sp1", 1, "you")


class Copies(Secure):
    def test_the_originals_stay_as_they_are_until_accept_which_makes_exactly_the_changes(self):
        before = state(os.path.join(self.home, "work"))
        project, notes = self.copy()
        self.write(project, "a.txt", "one\nTWO\nthree\n")
        os.unlink(os.path.join(project, "b.txt"))
        self.write(project, "new/c.txt", "c\n")
        self.commit(project, "the work")
        self.write(notes, "x.txt", "x1\nX2\n")
        os.unlink(os.path.join(notes, "y.txt"))
        os.unlink(os.path.join(notes, "sub", "z.txt"))
        self.write(notes, "more/w.txt", "w\n")
        self.write(notes, "__pycache__/m.pyc", "cache")
        found = self.s.changes("sp1", 1)
        self.assertEqual(found[0]["changes"], {"a.txt": "changed", "b.txt": "deleted", "new/c.txt": "added"})
        self.assertEqual(found[1]["changes"], {"x.txt": "changed", "y.txt": "deleted", "sub/z.txt": "deleted", "more": "added", "more/w.txt": "added"})
        self.assertIn("+TWO", self.s.changes_text("sp1", 1, full=True))
        self.assertIn("+X2", self.s.changes_text("sp1", 1, full=True))
        self.board("move", 1, "review")
        self.assertEqual(state(os.path.join(self.home, "work")), before)

        self.assertEqual(self.accept()["column"], "done")
        self.assertEqual(self.read(self.project, "a.txt"), "one\nTWO\nthree\n")
        self.assertFalse(os.path.exists(os.path.join(self.project, "b.txt")))
        self.assertEqual(self.read(self.project, "new/c.txt"), "c\n")
        self.assertEqual(self.read(self.project, "secret.env"), "key\n")
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, "")
        self.assertEqual(git(self.project, "branch", "--format=%(refname:short)").stdout, "main\n")
        after, old = state(self.notes), {k[6:]: v for k, v in before.items() if k.startswith("notes/")}
        self.assertEqual(set(old) - set(after), {"y.txt", "sub/z.txt"})
        self.assertEqual(set(after) - set(old), {"more", "more/w.txt"})
        self.assertEqual({n for n in after if n in old and after[n] != old[n]} - {"sub"}, {"x.txt"})  # of `sub` only the time

    def test_uncommitted_files_are_copied_and_never_come_back_as_commits(self):
        self.write(self.project, "a.txt", "one\ntwo\nthree\nmine\n")
        self.write(self.project, "draft.txt", "draft\n")
        project, _ = self.copy()
        self.assertEqual(self.read(project, "draft.txt"), "draft\n")
        self.assertEqual(git(project, "status", "--porcelain").stdout, "")
        self.write(project, "b.txt", "B\n")
        self.commit(project, "change b")
        self.assertEqual(self.accept()["column"], "done")
        self.assertEqual(git(self.project, "log", "--format=%s", "--no-merges", "--topo-order").stdout, "change b\nfirst\n")
        self.assertEqual(git(self.project, "log", "-1", "--no-merges", "--format=%an").stdout, "test\n")
        self.assertEqual(git(self.project, "status", "--porcelain").stdout, " M a.txt\n?? draft.txt\n")
        self.assertEqual(self.read(self.project, "a.txt"), "one\ntwo\nthree\nmine\n")

    def test_work_on_files_that_the_user_hasnt_committed_waits_for_the_user(self):
        self.write(self.project, "a.txt", "one\ntwo\nthree\nmine\n")
        project, _ = self.copy()
        self.write(project, "a.txt", "one\nTWO\nthree\nmine too\n")
        self.commit(project, "on top of it")
        self.board("move", 1, "review")
        before = state(self.project)
        self.assertIn("a.txt", self.refused("in-the-way", self.accept))
        self.assertEqual({n: v for n, v in state(self.project).items() if not n.startswith(".git")}, {n: v for n, v in before.items() if not n.startswith(".git")})
        self.assertEqual(self.card(1)["column"], "review")
        self.commit(self.project, "mine")
        self.assertEqual(self.accept()["column"], "done")
        self.assertEqual(self.read(self.project, "a.txt"), "one\nTWO\nthree\nmine too\n")

    def test_a_worktree_gets_a_repository_of_its_own(self):
        tree = os.path.join(self.project, ".claude", "worktrees", "t")
        git(self.project, "worktree", "add", "-q", "-b", "feat", tree)
        self.write(tree, "a.txt", "feat\n")
        self.board("edit", 1, "--project", tree)
        project, _ = self.copy()
        self.assertTrue(os.path.isdir(os.path.join(project, ".git")))
        self.assertFalse(os.path.exists(os.path.join(project, ".git", "worktrees")))
        self.assertEqual(self.read(project, "a.txt"), "feat\n")
        self.write(project, "b.txt", "B\n")
        self.commit(project, "b")
        self.accept()
        self.assertEqual(self.read(tree, "b.txt"), "B\n")
        self.assertEqual(self.read(self.project, "b.txt"), "b\n")

    def test_other_worktrees_and_passwords_arent_copied(self):
        git(self.project, "worktree", "add", "-q", "-b", "feat", os.path.join(self.project, "trees", "t"))
        git(self.project, "remote", "add", "origin", "https://me:pass@github.com/me/x.git")
        git(self.project, "config", "http.https://github.com/.extraheader", "AUTHORIZATION: basic abc")
        project, _ = self.copy()
        self.assertFalse(os.path.exists(os.path.join(project, "trees", "t")))
        config = self.read(project, ".git/config")
        self.assertIn("https://github.com/me/x.git", config)
        self.assertNotIn("pass", config)
        self.assertNotIn("abc", config)

    def test_what_cant_be_copied_is_refused_with_the_reason(self):
        board = self.store.load("sp1")
        card = lambda **more: {**board["cards"][0], **more}  # noqa: E731
        self.refused("too-much", self.s.card_folders, board, card(project=self.home))
        self.refused("too-much", self.s.card_folders, board, card(project=os.path.dirname(self.home)))
        self.refused("nested", self.s.card_folders, board, card(folders=[os.path.join(self.home, "work")]))
        self.refused("system-folder", self.s.card_folders, board, card(folders=["/etc"]))
        self.refused("no-folder", self.s.card_folders, board, card(folders=[os.path.join(self.home, "gone")]))
        found, cwd = self.s.card_folders(board, card(project=os.path.join(self.project, ".git", ".."), folders=[]))
        self.assertEqual((found, cwd), ([{"path": self.project, "git": True}], self.project))
        git(self.project, "checkout", "-q", "--detach")
        self.refused("no-branch", self.copy)

    @unittest.skipIf(os.getuid() == 0, "root reads everything")
    def test_a_file_that_cant_be_read_is_left_out_and_isnt_deleted(self):
        closed = os.path.join(self.notes, "closed")
        self.write(self.notes, "closed", "c\n")
        os.chmod(closed, 0)
        _, notes = self.copy()
        self.assertFalse(os.path.exists(os.path.join(notes, "closed")))
        self.assertEqual(self.s.changes("sp1", 1)[1]["changes"], {})
        self.assertIn("closed", self.s.work_text("sp1", self.card(1)))
        self.accept()
        self.assertTrue(os.path.exists(closed))


class Accepting(Secure):
    def test_a_conflict_changes_nothing_and_gives_the_session_fresh_copies(self):
        project, notes = self.copy()
        inode = os.stat(project).st_ino
        self.write(project, "a.txt", "one\nagent\nthree\n")
        self.commit(project, "agent's a")
        self.write(notes, "x.txt", "agent\nx2\n")
        self.write(notes, "y.txt", "agent's y\n")
        self.write(self.project, "a.txt", "one\nuser\nthree\n")
        self.commit(self.project, "user's a")
        self.write(self.notes, "x.txt", "x1\nuser\n")
        before = state(os.path.join(self.home, "work"))
        card = self.accept()
        self.assertEqual(state(os.path.join(self.home, "work")), before)
        self.assertEqual((card["column"], card["feedback"]), ("executing", None))
        self.assertIn("a.txt", card["redo"])
        self.assertIn("x.txt", card["redo"])
        self.assertNotIn("y.txt", card["redo"])
        # The folders are the same ones, as the container has them, with the new files and what still fits.
        self.assertEqual(os.stat(project).st_ino, inode)
        self.assertEqual(self.read(project, "a.txt"), "one\nuser\nthree\n")
        self.assertEqual(self.read(notes, "x.txt"), "x1\nuser\n")
        self.assertEqual(self.read(notes, "y.txt"), "agent's y\n")
        self.assertEqual(self.read(self.room().path("before", "1"), "x.txt"), "agent\nx2\n")
        self.assertEqual(self.read(self.room().path("before-kept", "1", "files"), "x.txt"), "x1\nx2\n")
        self.assertIn("agent's a", git(project, "log", "--format=%s", "card-1-sp1-before").stdout)
        self.assertIn("goes back to Review", self.s.work_text("sp1", card))
        self.board("move", 1, "tasks")
        self.board("move", 1, "executing")
        self.assertEqual(self.card(1)["redo"], card["redo"])
        # The session combines both, and the next Accept brings that.
        self.write(project, "a.txt", "one\nuser and agent\nthree\n")
        self.commit(project, "both")
        self.write(notes, "x.txt", "agent\nuser\n")
        self.board("move", 1, "review")
        self.assertIsNone(self.card(1)["redo"])
        self.assertEqual(self.accept()["column"], "done")
        self.assertEqual(self.read(self.project, "a.txt"), "one\nuser and agent\nthree\n")
        self.assertEqual(self.read(self.notes, "x.txt"), "agent\nuser\n")
        self.assertEqual(self.read(self.notes, "y.txt"), "agent's y\n")

    def test_changes_elsewhere_are_no_conflict(self):
        project, notes = self.copy()
        self.write(project, "a.txt", "one\nagent\nthree\n")
        self.commit(project, "a")
        self.write(notes, "x.txt", "agent\n")
        self.write(self.project, "b.txt", "user\n")
        self.commit(self.project, "b")
        self.write(self.notes, "y.txt", "user\n")
        self.write(self.notes, "sub/new.txt", "user\n")
        shutil.rmtree(os.path.join(notes, "sub"))
        self.assertEqual(self.accept()["column"], "done")
        self.assertEqual((self.read(self.project, "a.txt"), self.read(self.project, "b.txt")), ("one\nagent\nthree\n", "user\n"))
        self.assertEqual((self.read(self.notes, "x.txt"), self.read(self.notes, "y.txt")), ("agent\n", "user\n"))
        self.assertEqual(os.listdir(os.path.join(self.notes, "sub")), ["new.txt"])

    def test_a_file_the_user_made_or_deleted_is_a_conflict(self):
        _, notes = self.copy()
        self.write(notes, "new.txt", "agent\n")
        self.write(notes, "y.txt", "agent\n")
        self.write(self.notes, "new.txt", "user\n")
        os.unlink(os.path.join(self.notes, "y.txt"))
        plain = self.room().folders()[1]
        self.assertEqual(sorted(plain.check(plain.changes())[1]), ["new.txt", "y.txt"])
        self.assertEqual(self.accept()["column"], "executing")
        self.assertEqual(self.read(self.notes, "new.txt"), "user\n")
        self.assertFalse(os.path.exists(os.path.join(self.notes, "y.txt")))

    def test_nothing_is_written_through_a_link(self):
        _, notes = self.copy()
        self.write(notes, "sub/z.txt", "agent\n")
        self.write(notes, "sub/new.txt", "agent\n")
        away = os.path.join(self.home, "away")
        shutil.move(os.path.join(self.notes, "sub"), away)
        os.symlink(away, os.path.join(self.notes, "sub"))
        self.assertEqual(self.accept()["column"], "executing")
        self.assertEqual((self.read(away, "z.txt"), os.path.exists(os.path.join(away, "new.txt"))), ("z\n", False))

    def test_a_file_becomes_a_folder_and_a_folder_a_link(self):
        _, notes = self.copy()
        os.unlink(os.path.join(notes, "y.txt"))
        self.write(notes, "y.txt/inside", "i\n")
        shutil.rmtree(os.path.join(notes, "sub"))
        os.symlink("x.txt", os.path.join(notes, "sub"))
        os.chmod(os.path.join(notes, "x.txt"), 0o755)
        self.assertEqual(self.accept()["column"], "done")
        self.assertEqual(self.read(self.notes, "y.txt/inside"), "i\n")
        self.assertEqual(os.readlink(os.path.join(self.notes, "sub")), "x.txt")
        self.assertEqual(os.stat(os.path.join(self.notes, "x.txt")).st_mode & 0o777, 0o755)

    def test_a_write_that_fails_takes_back_those_before_it(self):
        _, notes = self.copy()
        for name in ("sub/keep.txt", "x.txt", "y.txt"):
            self.write(notes, name, "agent\n")
        os.unlink(os.path.join(notes, "sub", "z.txt"))
        self.write(notes, "a/new.txt", "agent\n")
        before = {n: (v[0], v[2]) for n, v in state(self.notes).items()}
        real, target = os.replace, os.path.join(self.notes, "y.txt")

        def replace(a, b):
            if b == target:
                raise OSError(28, "No space left on device")
            return real(a, b)

        with mock.patch.object(os, "replace", replace):
            self.assertIn("left as it was", self.refused("not-written", self.accept))
        self.assertEqual({n: (v[0], v[2]) for n, v in state(self.notes).items()}, before)
        self.assertEqual(self.card(1)["column"], "review")
        self.assertEqual(self.accept()["column"], "done")
        self.assertEqual(self.read(self.notes, "y.txt"), "agent\n")

    def test_work_that_isnt_committed_goes_back_to_the_session(self):
        project, _ = self.copy()
        self.write(project, "b.txt", "B\n")
        card = self.accept()
        self.assertEqual(card["column"], "executing")
        self.assertIn("b.txt", card["redo"])
        self.assertEqual(self.read(project, "b.txt"), "B\n")
        git(project, "checkout", "-q", "-b", "other")
        self.assertIn("is on other", self.accept()["redo"])

    def test_the_target_is_pushed_and_a_push_that_fails_is_tried_again(self):
        origin = os.path.join(self.home, "origin.git")
        subprocess.run(["git", "init", "-q", "--bare", origin], check=True, env=GIT_ENV)
        git(self.project, "remote", "add", "origin", origin)
        git(self.project, "push", "-q", "-u", "origin", "main")
        project, notes = self.copy()
        self.write(project, "b.txt", "B\n")
        self.commit(project, "b")
        self.write(notes, "y.txt", "agent\n")
        hook = os.path.join(origin, "hooks", "pre-receive")
        self.write(origin, "hooks/pre-receive", "#!/bin/sh\necho not today >&2\nexit 1\n")
        os.chmod(hook, 0o755)
        self.assertIn("merged here", self.refused("not-merged", self.accept))
        self.assertEqual(self.card(1)["column"], "review")
        merged = git(self.project, "rev-parse", "main").stdout
        os.unlink(hook)
        self.assertEqual(self.accept()["column"], "done")
        self.assertEqual(git(self.project, "rev-parse", "main").stdout, merged)
        self.assertEqual(git(origin, "rev-parse", "main").stdout, merged)
        self.assertFalse(has_ref(self.project, "refs/heads/card-1-sp1"))

    def test_a_merge_that_the_project_refuses_changes_nothing(self):
        project, notes = self.copy()
        self.write(project, "b.txt", "B\n")
        self.commit(project, "b")
        self.write(notes, "y.txt", "agent\n")
        self.write(self.project, ".git/hooks/pre-merge-commit", "#!/bin/sh\necho no >&2\nexit 1\n")
        os.chmod(os.path.join(self.project, ".git/hooks/pre-merge-commit"), 0o755)
        self.refused("not-merged", self.accept)
        self.assertEqual((self.read(self.project, "b.txt"), self.read(self.notes, "y.txt")), ("b\n", "y\n"))
        self.assertFalse(has_ref(self.project, "refs/heads/card-1-sp1"))

    def test_afterwards_only_the_conversation_is_left_and_a_deleted_card_leaves_nothing(self):
        self.copy()
        self.write(self.room().path("home", ".claude", "projects", "p"), f"{A}.jsonl", "{}\n")
        self.accept()
        with mock.patch.object(self.s, "docker") as docker:
            self.s.finished("sp1", 1)
            docker.assert_called_with("rm", "-f", "herdr-kanban-card-1-sp1")
            self.assertEqual(sorted(os.listdir(self.room().at)), ["home", "meta.json"])
            self.assertEqual(len(kanban.session_files(A)), 1)
            gone = []
            with mock.patch.object(kanban, "start_clean", lambda *a: gone.append(a)):
                self.board("rm", 1)
            self.assertEqual(gone, [("sp1", 1)])
            self.s.clean("sp1", 1)
        self.assertFalse(os.path.exists(self.room().at))

    def test_the_board_accepts_it_by_the_same_command(self):
        project, _ = self.copy()
        self.write(project, "b.txt", "B\n")
        self.commit(project, "b")
        self.board("move", 1, "review")
        self.board("accept", 1)
        self.assertEqual((self.card(1)["column"], self.read(self.project, "b.txt")), ("done", "B\n"))


class FromGitHub(Secure, GitHubCase):
    def test_a_card_from_an_issue_brings_its_work_back_and_then_tells_the_issue(self):
        self.link()
        self.github.issue(MINE)
        self.check()
        self.board("edit", 2, "--project", self.project)
        self.board("move", 2, "executing", "--no-start")
        board, room = self.store.load("sp1"), self.s.Room("sp1", 2)
        self.s.make_copies(self.store, room, board, kanban.find(board, 2), lambda text: None)
        self.s.begin(self.store, room, kanban.find(board, 2))
        copy = room.folders()[0].at
        self.write(copy, "b.txt", "fixed\n")
        self.commit(copy, "fix")
        self.assertEqual((self.read(self.project, "b.txt"), self.github.comments(MINE)), ("b\n", []))
        self.board("move", 2, "review", "--note", f"Fixed it, see {room.at}/copies and {self.project}/b.txt")
        self.board("accept", 2)
        self.assertEqual((self.card(2)["column"], self.read(self.project, "b.txt")), ("done", "fixed\n"))
        self.assertTrue(self.report())
        [posted] = self.github.comments(MINE)
        self.assertIn("Fixed it", posted["body"])
        self.assertNotIn(self.home, posted["body"])
        self.assertEqual(self.github.repos[MINE]["issues"][1]["state"], "closed")


class Starting(Secure):
    def setUp(self):
        super().setUp()
        tools = os.path.join(self.home, "tools")
        self.write(tools, "docker", DOCKER)
        os.chmod(os.path.join(tools, "docker"), 0o755)
        self.path = f"{tools}:/usr/bin:/bin"
        os.environ["PATH"] = self.path
        self.tokens(claude="sk-ant-oat01-x", git="github_pat_x")

    def env(self, **extra):
        return super().env(**{**({"PATH": self.path} if hasattr(self, "path") else {}), **extra})

    def tokens(self, **tokens):
        self.write(self.home, ".local/share/herdr-kanban/tokens.json", json.dumps(tokens))

    def docker_log(self):
        return self.read(self.home, "docker.log").splitlines()

    def test_the_work_starts_in_the_container_and_nowhere_else(self):
        self.queue(1, "--queue")
        self.launch()
        [args] = self.runs
        at = args.index("secure-run")
        self.assertEqual(args[at + 1:at + 4], ("sp1", "1", "claude"))
        self.assertFalse([a for a in args if a.startswith("--worktree")])
        self.assertTrue(self.card(1)["session"]["secure"])

    def test_its_container_reads_the_images_of_the_card_and_attaches_none(self):
        picture = os.path.join(self.home, "p.png")
        with open(picture, "wb") as f:
            f.write(b"\x89PNG\r\n\x1a\nx")
        self.copy()
        room, folder = self.room(), os.path.join(self.home, "app", "data", "kanban", "images", "sp1", "1")
        with mock.patch.object(self.s, "image_for", lambda *a: "image"):
            self.s.prepare_container(room, lambda text: None)
        self.assertTrue(os.path.isdir(folder))  # Docker would make it as root
        self.assertIn(f"type=bind,src={folder},dst=/kanban/images,readonly", " ".join(self.docker_log()))
        self.board("image", 1, "add", picture)
        file = self.card(1)["images"][0]["file"]
        self.assertTrue(os.path.exists(os.path.join(folder, file)))
        broker = self.s.Broker(self.store, room, "t1")
        self.addCleanup(broker.close)
        with mock.patch.dict(os.environ, {"HC_TERMINAL_ID": "t1"}):
            self.board("link", 1, "--terminal", "t1", "--session", A, "--started", "--secure")
            says = broker.answer({"args": [], "session": A})["stdout"]
            self.assertIn(f"/kanban/images/{file}", says)
            self.assertNotIn("kanban image add", says)
            for args in (["image", "add", picture], ["idea", "Stolen", "--image", picture], ["idea", "Stolen", f"--im={picture}"]):
                self.assertEqual(broker.answer({"args": args, "session": A})["code"], 1, args)
        self.assertEqual(len(self.board("ls")["cards"]), 1)

    def test_without_docker_or_a_token_it_doesnt_start_and_says_why(self):
        def stuck(because):
            self.queue(1, "--queue")
            self.launch()
            card = self.card(1)
            self.assertEqual((card["column"], self.runs), ("stuck", []))
            self.assertIn(because, card["stuck"])
            self.board("move", 1, "tasks")

        self.write(self.home, "no-docker", "")
        stuck("needs Docker")
        os.unlink(os.path.join(self.home, "no-docker"))
        self.tokens(git="github_pat_x")
        stuck("Claude token")
        git(self.project, "remote", "add", "origin", self.home)
        self.tokens(claude="sk-ant-oat01-x")
        stuck("GitHub token")

    def test_the_switch_is_the_users_and_nothing_else_works_on_the_card(self):
        self.board("link", 1, "--session", A, ok=False)
        self.board("link", 1, "--session", A, "--helper", ok=False)
        self.board("link", 1, "--session", A, "--terminal", "t1", "--secure")
        agent = {"CLAUDECODE": "1", "CLAUDE_CODE_SESSION_ID": A}
        self.assertNotEqual(self.run_kanban(["edit", "--no-secure"], **agent).returncode, 0)
        self.assertEqual(self.run_kanban(["edit", "--no-folder", self.notes], **agent).returncode, 0)
        self.assertEqual(self.card(1)["folders"], [])
        self.copy()
        for change in (["--no-secure"], ["--project", self.notes], ["--folder", self.notes]):
            self.assertIn("has begun", self.board("edit", 1, *change, ok=False)["error"]["message"])
        self.board("add", "Other", "--column", "executing")
        self.board("edit", 2, "--secure", ok=False)

    def test_a_session_from_before_the_switch_isnt_used(self):
        self.board("edit", 1, "--no-secure")
        self.board("move", 1, "executing")
        self.board("link", 1, "--session", A, "--terminal", "t1")
        self.board("move", 1, "tasks")
        self.board("edit", 1, "--secure")
        self.queue(1, "--queue")
        self.launch()
        self.assertEqual((self.sent, len(self.runs)), ([], 1))
        self.assertNotEqual(self.card(1)["session"]["id"], A)

    def secure_run(self, *claude):
        """The program of the tab, in this process: signals and the terminal stay as they are."""
        with mock.patch.object(self.s.signal, "signal"), mock.patch.object(self.s, "report"), \
             mock.patch.object(self.s, "claude_version", lambda: "2.0.0"), mock.patch.object(sys, "stdout"), mock.patch.object(sys, "stderr"):
            return self.s.run(self.store, "sp1", 1, ["claude", "--session-id", A, *claude])

    def begin(self):
        self.board("move", 1, "executing")
        self.board("link", 1, "--session", A, "--terminal", "t1", "--secure", "--started")

    def test_what_the_container_gets(self):
        user = os.path.join(self.home, ".claude")
        self.write(user, "CLAUDE.md", "be kind\n")
        self.write(user, "skills/mine/SKILL.md", "mine\n")
        self.write(user, "settings.json", json.dumps({"model": "sonnet", "hooks": {"Stop": []}, "permissions": {"allow": ["Bash"]}}))
        before = state(user)
        self.begin()
        self.assertEqual(self.secure_run("--permission-mode=bypassPermissions", "--worktree=w", "--dangerously-skip-permissions", "do it"), 0)
        log = self.docker_log()
        create = next(x for x in log if x.startswith("create"))
        room = self.room()
        mounts = [x.partition(" ")[0] for x in create.split("--mount ")[1:]]
        self.assertEqual(mounts[:3], [f"type=bind,src={room.path('home')},dst={self.home}", f"type=bind,src={room.path('copies', '0')},dst={self.project}",
                                      f"type=bind,src={room.path('copies', '1')},dst={self.notes}"])
        # Nothing else of the user, but the images of this card, which it only reads.
        images = os.path.join(self.home, "app", "data", "kanban", "images", "sp1", "1")
        self.assertEqual([m for m in mounts if not m.startswith(f"type=bind,src={room.at}/")], [f"type=bind,src={images},dst=/kanban/images,readonly"])
        self.assertIn(f"--user {os.getuid()}:{os.getgid()} --cap-drop ALL --security-opt no-new-privileges", create)
        ran = next(x for x in log if x.startswith("exec"))
        self.assertTrue(ran.endswith(f"claude --permission-mode=auto --session-id {A} do it"), ran)
        self.assertNotIn("sk-ant", "\n".join(log))
        inside = room.path("home", ".claude")
        self.assertEqual((self.read(inside, "CLAUDE.md"), self.read(inside, "skills/mine/SKILL.md")), ("be kind\n", "mine\n"))
        settings = json.loads(self.read(inside, "settings.json"))
        self.assertEqual((settings["model"], "permissions" in settings, len(settings["hooks"])), ("sonnet", False, 8))
        self.assertEqual(state(user), before)
        self.assertEqual(self.card(1)["work"], {"branch": "card-1-sp1", "target": "main", "worktree": None, "tip": None})

    def test_the_copies_stay_once_the_work_has_begun(self):
        self.board("link", 1, "--session", A, "--terminal", "t1", "--secure")
        self.secure_run()  # it is planned: the copies are made at each start
        self.assertFalse(self.room().begun)
        self.assertIsNone(self.card(1)["work"])
        self.write(self.project, "b.txt", "later\n")
        self.begin()
        self.secure_run()
        project = self.room().path("copies", "0")
        self.assertEqual(self.read(project, "b.txt"), "later\n")
        self.write(project, "b.txt", "the work\n")
        self.board("move", 1, "review")
        self.board("move", 1, "tasks", "--note", "more")
        self.board("move", 1, "executing")
        self.secure_run()
        self.assertEqual(self.read(project, "b.txt"), "the work\n")

    def test_a_start_that_fails_puts_the_card_in_stuck(self):
        self.begin()
        git(self.project, "checkout", "-q", "--detach")
        self.assertEqual(self.secure_run(), 1)
        self.assertIn("detached HEAD", self.card(1)["stuck"])
        self.assertFalse(kanban.worked_before(self.card(1)))

    def ask(self, broker, *args, stdin="", session=A):
        with socket.socket(socket.AF_UNIX) as s:
            s.connect(broker.path)
            s.sendall(json.dumps({"args": args, "stdin": stdin, "session": session, "cwd": self.project}).encode() + b"\n")
            with s.makefile("rb") as f:
                return json.loads(f.read())

    def test_from_inside_kanban_knows_only_this_card(self):
        self.copy()
        self.board("link", 1, "--session", A, "--terminal", "t1", "--secure")
        self.board("step", 1, "add", "first")
        self.board("add", "Other", "--column", "executing")
        self.board("link", 2, "--session", B)
        broker = self.s.Broker(self.store, self.room(), "t1")
        self.addCleanup(broker.close)
        shown = self.ask(broker)
        self.assertIn("This is a secure card", shown["stdout"])
        self.assertIn("card-1-sp1", shown["stdout"])
        self.assertEqual(self.ask(broker, "step", "done", "1")["code"], 0)
        self.assertTrue(self.card(1)["checklist"][0]["done"])
        self.assertEqual(self.ask(broker, "board", "ls")["code"], 1)
        self.assertEqual(self.ask(broker, "secure-login")["code"], 1)
        stop = {"hook_event_name": "Stop", "session_id": A, "last_assistant_message": "finished"}
        self.write(self.room().path("copies", "0"), "b.txt", "B\n")
        blocked = json.loads(self.ask(broker, "hook", stdin=json.dumps(stop))["stdout"])
        self.assertEqual(blocked["decision"], "block")
        self.assertEqual(self.card(1)["column"], "executing")
        self.commit(self.room().path("copies", "0"), "b")
        self.assertEqual(self.ask(broker, "hook", stdin=json.dumps(stop))["stdout"], "")
        self.assertEqual((self.card(1)["column"], self.card(1)["result"]), ("review", "finished"))
        self.assertIn("Risky", self.ask(broker, session=B)["stdout"])  # card #2 has it outside

    def test_the_session_is_known_while_it_runs(self):
        with self.room().running(A, "t1"):
            self.assertEqual(kanban.running_pid(A), os.getpid())
        self.assertIsNone(kanban.running_pid(A))

    def test_the_tokens(self):
        self.s.check_tokens("sk-ant-oat01-abc", "github_pat_abc")
        self.refused("bad-token", self.s.check_tokens, "sk-ant-api03-abc", "")
        self.refused("bad-token", self.s.check_tokens, "", "ghp_abc")


if __name__ == "__main__":
    unittest.main()
