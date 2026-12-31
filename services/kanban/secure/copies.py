"""The copies that a secure card's session works on: made from the user's folders, compared with them, and brought
back at Accept.

A git folder comes back as commits, a plain one file by file. Everything is looked at before anything is written,
and what can't be written makes nothing change. `k` is the kanban command (see secure() there).

Once a session had a copy, git runs on it only in a `box` (Box in secure.py): the settings in its .git can start any
program. What comes out of there is data: text, and commits by git's own protocol.
"""

import concurrent.futures
import contextlib
import json
import os
import shlex
import shutil
import stat

k = None  # set by whoever loads this

SMALL = 1 << 20          # files up to this size are kept as they were, to compare and combine with
START = "refs/kanban/start"   # in a copy: the commit that the card's work starts from
SAFE = ("-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "commit.gpgSign=false")
PLAINLY = ("--no-ext-diff", "--no-textconv")   # a diff shows what is there, not what a program makes of it
COPIES_IN = 1800         # seconds that git may take for one step in a large repository
AS_IT_WAS = "Files as they were when they were copied, not committed by the user"


# --- What there is in a folder -------------------------------------------------------------------


def look(path):
    """What is at a path, without following a link; None when there is nothing."""
    try:
        s = os.lstat(path)
    except (FileNotFoundError, NotADirectoryError):
        return None
    kind = "d" if stat.S_ISDIR(s.st_mode) else "l" if stat.S_ISLNK(s.st_mode) else "f" if stat.S_ISREG(s.st_mode) else "?"
    entry = {"t": kind, "mode": stat.S_IMODE(s.st_mode)}
    if kind == "f":
        entry.update({"size": s.st_size, "times": [s.st_mtime_ns, s.st_ctime_ns]})
    elif kind == "l":
        entry["to"] = os.readlink(path)
    return entry


def walk(root, skip=()):
    """Every path below a folder, relative to it, a folder before what is in it. `skip` is left out."""
    todo = [""]
    while todo:
        folder = todo.pop()
        with os.scandir(os.path.join(root, folder)) as found:
            for item in sorted(found, key=lambda e: e.name):
                name = os.path.join(folder, item.name)
                if name in skip:
                    continue
                yield name
                if item.is_dir(follow_symlinks=False):
                    todo.append(name)


def size_of(root, skip=()):
    """How many bytes and files a copy of a folder takes. What can't be read isn't copied, so it doesn't count."""
    size = files = 0
    todo = [root]
    while todo:
        folder = todo.pop()
        try:
            with os.scandir(folder) as found:
                for item in found:
                    if os.path.relpath(item.path, root) in skip:
                        continue
                    if item.is_dir(follow_symlinks=False):
                        todo.append(item.path)
                    elif item.is_file(follow_symlinks=False):
                        size += item.stat(follow_symlinks=False).st_size
                        files += 1
        except OSError:
            continue
    return size, files


def copy_tree(source, target, skip=()):
    """Copies a folder. Links stay links. Returns what each path was, there and in the copy, and what
    was left out: what this user can't read, and what is neither a file, a folder nor a link."""
    entries, left_out, folders = {}, [], []
    os.makedirs(target, exist_ok=True)

    def copy(name):
        src, dst = os.path.join(source, name), os.path.join(target, name)
        entry = look(src)  # before it is read, so that a change made meanwhile is seen as one
        if entry is None:
            return False
        if entry["t"] == "d":
            os.listdir(src)  # refused here when it can't be read
            os.makedirs(dst, exist_ok=True)
            folders.append((src, dst))
        elif entry["t"] == "l":
            os.symlink(entry["to"], dst)
        elif entry["t"] == "f":
            shutil.copy2(src, dst)
            entry["copy"] = look(dst)["times"]
        else:
            left_out.append(name)
            return False
        entries[name] = entry
        return entry["t"] == "d"

    todo = [""]
    while todo:
        folder = todo.pop()
        for name in sorted(os.listdir(os.path.join(source, folder))):
            name = os.path.join(folder, name)
            if name in skip:
                continue
            try:
                if copy(name):
                    todo.append(name)
            except PermissionError:
                left_out.append(name)
    for src, dst in reversed(folders):  # last: a folder that is read-only could not be filled
        shutil.copystat(src, dst)
    return entries, left_out


def same_file(a, b):
    """Whether two files have the same content."""
    with open(a, "rb") as f, open(b, "rb") as g:
        while True:
            x, y = f.read(1 << 20), g.read(1 << 20)
            if x != y:
                return False
            if not x:
                return True


def equal(a, at_a, b, at_b):
    """Whether two paths hold the same: `a` and `b` are what look() says of them."""
    if a is None or b is None:
        return a is b
    if a["t"] != b["t"]:
        return False
    if a["t"] == "l":
        return a["to"] == b["to"]
    if a["t"] == "f":
        return a["mode"] == b["mode"] and a["size"] == b["size"] and same_file(at_a, at_b)
    return a["t"] == "d"


# --- A plain folder ------------------------------------------------------------------------------


class Plain:
    """A folder without git. `at` is the copy, `kept` has what is needed to compare: a list of what
    was copied, and the small files as they were."""

    def __init__(self, folder, at, kept):
        self.folder, self.path, self.at, self.kept, self.box = folder, folder["path"], at, kept, None

    def make(self):
        entries, left_out = copy_tree(self.path, self.at)
        os.makedirs(self.kept, exist_ok=True)
        for name, entry in entries.items():
            if entry["t"] == "f" and entry["size"] <= SMALL and not self.of_git(name):
                small = os.path.join(self.kept, "files", name)
                os.makedirs(os.path.dirname(small), exist_ok=True)
                shutil.copy2(os.path.join(self.at, name), small)
        with open(os.path.join(self.kept, "list.json"), "w", encoding="utf-8") as f:
            json.dump(entries, f)
        self.folder["left_out"] = left_out

    def size(self):
        return size_of(self.path)

    def was(self):
        with open(os.path.join(self.kept, "list.json"), encoding="utf-8") as f:
            return json.load(f)

    @staticmethod
    def of_git(name):
        return ".git" in name.split(os.sep)

    def unchanged(self, entry, name, now, at, times):
        """Whether a path is still as it was copied. `times` says which times of the entry count for it."""
        if now is None or now["t"] != entry["t"]:
            return False
        if entry["t"] == "l":
            return now["to"] == entry["to"]
        if now["mode"] != entry["mode"]:
            return False
        if entry["t"] == "d" or now["times"] == entry[times]:
            return True
        small = os.path.join(self.kept, "files", name)
        return now["size"] == entry["size"] and os.path.exists(small) and same_file(small, at)

    def changes(self):
        """What the session did, as { path: "added" | "changed" | "deleted" }. New caches don't count, and
        neither does what it did to the history of a repository that was in the folder."""
        was, found = self.was(), {}
        repos = {name for name in was if os.path.basename(name) == ".git"}

        def ignored(name, new):
            parts = name.split(os.sep)
            return any(os.sep.join(parts[:i]) in repos for i in range(1, len(parts) + 1)) \
                or (new and any(p in k.CACHES for p in parts))

        there = set()
        for name in walk(self.at):
            there.add(name)
            entry = was.get(name)
            if ignored(name, entry is None):
                continue
            at = os.path.join(self.at, name)
            now = look(at)
            if entry is None:
                if now["t"] != "?" and name not in self.folder["left_out"]:
                    found[name] = "added"
            elif not self.unchanged(entry, name, now, at, "copy"):
                found[name] = "changed"
        for name in was:
            if name not in there and not ignored(name, False):
                found[name] = "deleted"
        return found

    def check(self, changes):
        """The changes that can be made in the original, and those that can't: it isn't as it was copied."""
        was, onto = self.was(), self.path
        ready, conflicts = {}, []
        for name, what in changes.items():
            target, source = os.path.join(onto, name), os.path.join(self.at, name)
            there, wanted = look(target), None if what == "deleted" else look(source)
            if equal(there, target, wanted, source) and (wanted is None or wanted["t"] != "d" or there["mode"] == wanted["mode"]):
                continue  # done already
            if name in was:
                good = self.unchanged(was[name], name, there, target, "times") or (there is None and wanted is None)
            else:
                good = there is None or there["t"] == wanted["t"] == "d"
            if good:
                good = self.reachable(onto, name, changes)
            if good:
                ready[name] = what
            else:
                conflicts.append(name)
        return ready, conflicts

    def reachable(self, onto, name, changes):
        """Whether the folder of a path is a real one, or becomes one by the same changes: nothing is written or deleted through a link."""
        folder = os.path.dirname(name)
        while folder:
            there, mine = look(os.path.join(onto, folder)), look(os.path.join(self.at, folder))
            if not (there and there["t"] == "d") and not (folder in changes and mine and mine["t"] == "d"):
                return False
            folder = os.path.dirname(folder)
        return look(onto) is not None

    def bring(self, changes, undo, onto=None):
        """Makes the checked changes in the original. When one fails, those before it are taken back.
        `undo` is a folder that gets what is replaced or deleted, until all is done."""
        onto = onto or self.path
        shutil.rmtree(undo, ignore_errors=True)
        os.makedirs(undo)
        back = []  # how to take each step back, the last one first

        def out(name, entry):
            """Takes away what is there now."""
            target, kept = os.path.join(onto, name), os.path.join(undo, str(len(back)))
            if entry["t"] == "d":
                os.rmdir(target)
                back.append(lambda: (os.mkdir(target), os.chmod(target, entry["mode"])))
                return
            shutil.copy2(target, kept, follow_symlinks=False)
            back.append(lambda: put(kept, target))
            os.unlink(target)

        def put(source, target):
            new = os.path.join(os.path.dirname(target), f".{os.path.basename(target)[:80]}.kanban-{os.getpid()}")
            try:
                shutil.copy2(source, new, follow_symlinks=False)
                os.replace(new, target)
            finally:
                with contextlib.suppress(FileNotFoundError):
                    os.unlink(new)

        try:
            wanted = {name: None if what == "deleted" else look(os.path.join(self.at, name)) for name, what in changes.items()}
            for name in sorted(changes, reverse=True):  # what is inside a folder before the folder
                there = look(os.path.join(onto, name))
                if there and (wanted[name] is None or wanted[name]["t"] != there["t"]):
                    if there["t"] == "d" and wanted[name] is None and os.listdir(os.path.join(onto, name)):
                        continue  # something new is in it, or something that stays
                    out(name, there)
            for name in sorted(changes):
                if wanted[name] is None:
                    continue
                target, source = os.path.join(onto, name), os.path.join(self.at, name)
                there = look(target)
                if wanted[name]["t"] == "d":
                    if there is None:
                        os.mkdir(target)
                        back.append(lambda target=target: os.rmdir(target))
                    elif there["mode"] != wanted[name]["mode"]:
                        back.append(lambda target=target, mode=there["mode"]: os.chmod(target, mode))
                    os.chmod(target, wanted[name]["mode"] | stat.S_IWUSR | stat.S_IXUSR)
                    continue
                kept = os.path.join(undo, str(len(back)))
                if there is not None:
                    shutil.copy2(target, kept, follow_symlinks=False)
                put(source, target)  # at once, so there is nothing to take back when it fails
                back.append((lambda target=target: os.unlink(target)) if there is None else (lambda kept=kept, target=target: put(kept, target)))
            for name in sorted(changes, reverse=True):
                if wanted[name] and wanted[name]["t"] == "d":
                    os.chmod(os.path.join(onto, name), wanted[name]["mode"])
        except BaseException as e:
            failed = []
            for step in reversed(back):
                try:
                    step()
                except OSError as again:
                    failed.append(str(again))
            if failed:  # what was there is still in `undo`
                raise k.Refused("half-done", f"{onto} couldn't be changed ({e}), and not everything could be put back: {failed[0]}. "
                                             f"The files that were there are in {undo}")
            shutil.rmtree(undo, ignore_errors=True)
            if isinstance(e, OSError):
                raise k.Refused("not-written", f"{onto} couldn't be changed, so it was left as it was: {e}")
            raise
        shutil.rmtree(undo, ignore_errors=True)

    def diff(self):
        """The changes as text."""

        def part(change):
            name, what = change
            new, old = os.path.join(self.at, name), os.path.join(self.kept, "files", name)
            now = look(new)
            if (now or {"t": "f"})["t"] != "f":
                return f"{what}: {name}\n"
            if what != "added" and not os.path.exists(old):
                return f"{what}: {name} (large)\n"
            r = k.git("/", *SAFE, "diff", *PLAINLY, "--no-index", "--", old if what != "added" else os.devnull, new if now else os.devnull, through=boxed(self))
            lines = r.stdout.splitlines(keepends=True)
            start = next((i for i, x in enumerate(lines) if x.startswith(("@@", "Binary"))), len(lines))
            return f"{what}: {name}\n" + "".join(lines[start:])

        with concurrent.futures.ThreadPoolExecutor(8) as pool:  # each one is a `docker exec`, which takes a moment
            return "\n".join(pool.map(part, sorted(self.changes().items())))


# --- A git folder --------------------------------------------------------------------------------


def boxed(copy):
    """The command in front of git on a copy. Never without one: see above."""
    if not copy.box:
        raise k.Refused("no-box", f"git runs on the copy of {copy.path} only in a container")
    return copy.box


def must(r, what):
    if r.returncode:
        raise k.Refused("git-failed", f"{what}: {k.git_says(r)}")
    return r.stdout.strip()


def conflicts_of(r):
    """What `git merge-tree --write-tree --name-only` found: (tree, conflicting files)."""
    lines = r.stdout.splitlines()
    if r.returncode == 1 and len(lines) > 1:
        return None, list(dict.fromkeys(lines[1:]))
    if r.returncode or not lines:
        raise k.Refused("git-failed", f"git couldn't try the merge: {k.git_says(r)}")
    return lines[0], []


class Git:
    """A folder with a git repository. Its copy has a repository of its own, also when the folder is a worktree.

    The card's work is a branch there that starts at START: the commit that was checked out, or one on top of it
    with the files that the user hadn't committed (`snapshot`). That one never leaves the copy.
    """

    def __init__(self, folder, at, kept):
        self.folder, self.path, self.at, self.kept, self.box = folder, folder["path"], at, kept, None

    def git(self, *args):
        return k.git(self.at, *SAFE, *args, timeout=COPIES_IN, through=boxed(self))

    def git_here(self, *args, **more):
        """Git on this computer, only while the copy is made: no session had it yet."""
        return k.git(self.at, *SAFE, *args, timeout=COPIES_IN, **more)

    def side(self, command):
        """The other side of a fetch or push: git in the box, which gets the path of the copy as its last argument."""
        return shlex.join([*boxed(self), "git", *SAFE, command])

    def fetch(self, into, *refs):
        """Fetches from the copy into a repository that no session can reach."""
        must(k.git(into, *SAFE, "fetch", "-q", "--no-tags", f"--upload-pack={self.side('upload-pack')}", self.at, *refs, timeout=COPIES_IN),
             "git couldn't read the work in the copy")

    def push(self, source, *refs):
        """The other way: pushes from such a repository into the copy."""
        must(k.git(source, *SAFE, "push", "-q", "--no-verify", "--no-signed", "--no-follow-tags", f"--receive-pack={self.side('receive-pack')}",
                   self.at, *refs, timeout=COPIES_IN), "git couldn't put the earlier work into the fresh copy")

    def skipped(self):
        """What isn't copied: git's own folder, which is put together below, and other worktrees inside this one."""
        inside = [os.path.relpath(p, self.path) for p, _ in k.worktrees(self.path)[1] if p.startswith(self.path + os.sep)]
        return {".git", os.path.join(".claude", "worktrees"), *inside}

    def common(self):
        """The repository itself, which worktrees share."""
        return must(k.git(self.path, "rev-parse", "--path-format=absolute", "--git-common-dir"), f"git can't read {self.path}")

    def size(self):
        return tuple(map(sum, zip(size_of(self.path, self.skipped()), size_of(self.common(), {"worktrees"}))))

    def make(self, branch):
        path, at = self.path, self.at
        what = k.under_way(path)
        if what:
            raise k.Refused("under-way", f"{what} is under way in {path}. Finish it first")
        head, target = k.git_sha(path, "HEAD"), k.git(path, "symbolic-ref", "--quiet", "--short", "HEAD").stdout.strip()
        if not head:
            raise k.Refused("no-commit", f"the repository in {path} has no commit yet. Make a first one")
        if not target:
            raise k.Refused("no-branch", f"{path} is on no branch (detached HEAD). Check out the branch that gets the work")
        common = self.common()
        own = k.git_dir(path)
        _, left_out = copy_tree(path, at, self.skipped())
        repo = os.path.join(at, ".git")
        copy_tree(common, repo, {"worktrees", "index.lock"})
        if os.path.realpath(own) != os.path.realpath(common):  # a worktree has these of its own
            for name in ("HEAD", "index"):
                if os.path.exists(os.path.join(own, name)):
                    shutil.copy2(os.path.join(own, name), os.path.join(repo, name))
        self.clean_config()
        borrowed = os.path.join(repo, "objects", "info", "alternates")
        if os.path.exists(borrowed):  # objects in a folder that the container doesn't have
            must(self.git_here("repack", "-a", "-d", "-q"), "git couldn't complete the copy")
            os.unlink(borrowed)

        def taken(name):
            return any(k.git_sha(path, ref) for ref in (f"refs/heads/{name}", f"refs/remotes/origin/{name}"))

        name, n = branch, 1
        while taken(name):
            n += 1
            name = f"{branch}-{n}"
        must(self.git_here("checkout", "-q", "-B", name), "git couldn't make the branch in the copy")
        self.git_here("update-index", "-q", "--refresh")  # the copied files have other times: without this every look reads all of them
        dirty = must(self.git_here("status", "--porcelain"), "git can't read the copy")
        if dirty:
            must(self.git_here("add", "-A"), "git couldn't add the files that aren't committed")
            must(self.git_here("commit", "-q", "--no-verify", "--allow-empty", "-m", AS_IT_WAS, env=IDENTITY), "git couldn't keep the files that aren't committed")
        must(self.git_here("update-ref", START, "HEAD"), "git couldn't mark the start")
        self.folder.update({"branch": name, "target": target, "snapshot": bool(dirty), "left_out": left_out})

    def clean_config(self):
        """The copy's settings, without where the original is, and without passwords: the container has one of its own."""
        config = ("config", "--file", os.path.join(self.at, ".git", "config"))
        self.git_here(*config, "core.bare", "false")
        self.git_here(*config, "--unset-all", "core.worktree")
        for line in self.git_here(*config, "--null", "--list").stdout.split("\0"):
            key, _, value = line.partition("\n")
            if key.startswith("credential.") or key.endswith(".extraheader"):
                self.git_here(*config, "--unset-all", key)
            elif key.startswith("remote.") and key.endswith(("url",)) and value.startswith("http") and "@" in value.split("/")[2]:
                scheme, _, rest = value.partition("://")
                self.git_here(*config, "--replace-all", key, f"{scheme}://{rest.partition('@')[2]}")

    def unfinished(self):
        """Why the copy isn't ready for Accept, for its session; None when it is."""
        on = self.git("symbolic-ref", "--quiet", "--short", "HEAD").stdout.strip()
        branch = self.folder["branch"]
        if on != branch:
            return f"{self.path} is on {on or 'no branch'}, and only commits on {branch} are brought back"
        what = k.under_way(self.at, os.path.join(self.at, ".git"))
        if what:
            return f"{what} is under way in {self.path}"
        left = k.tree_state(self.at, timeout=k.MERGE_TIMEOUT, through=boxed(self))["dirty"]
        return f"{self.path} has files that aren't committed: {k.shorten(', '.join(left), 300)}" if left else None

    def changes(self):
        """What the session did, with what it hasn't committed yet: { path: "added" | "changed" | "deleted" }."""
        names = {"A": "added", "D": "deleted"}
        items = self.git("diff", "--no-renames", "--name-status", "-z", START).stdout.split("\0")
        found = {name: names.get(what, "changed") for what, name in zip(items[::2], items[1::2])}
        for name in self.git("ls-files", "--others", "--exclude-standard", "-z").stdout.split("\0"):
            if name and not any(part in k.CACHES for part in name.split("/")):
                found[name] = "added"
        return found

    def diff(self):
        log = self.git("log", "--reverse", "--format=%h %s", f"{START}..HEAD").stdout
        new = self.git("ls-files", "--others", "--exclude-standard").stdout
        return (f"Commits:\n{log}\n" if log else "") + self.git("diff", *PLAINLY, START).stdout \
            + (f"\nNew files that aren't committed:\n{new}" if new else "")

    # Bringing it back. Everything is tried in `scratch`, a repository that only borrows the original's objects.

    def borrow(self, scratch):
        """Makes `scratch`, and fetches the work and its start into it. Returns their commits, (start, tip)."""
        shutil.rmtree(scratch, ignore_errors=True)
        os.makedirs(scratch)
        must(k.git(scratch, "init", "-q", "--bare"), "git couldn't try the merge")
        common = self.common()
        with open(os.path.join(scratch, "objects", "info", "alternates"), "w", encoding="utf-8") as f:
            f.write(os.path.join(common, "objects") + "\n")
        if os.path.exists(os.path.join(common, "shallow")):
            shutil.copy2(os.path.join(common, "shallow"), scratch)
        self.fetch(scratch, f"+refs/heads/{self.folder['branch']}:refs/heads/work", f"+{START}:{START}")
        return k.git_sha(scratch, START), k.git_sha(scratch, "refs/heads/work")

    def prepare(self, scratch):
        """Looks whether the work can be merged. Returns (commit to merge or None, why the user has to do
        something first or None, conflicting files)."""
        path, target = self.path, self.folder["target"]
        if self.folder.get("merged"):  # an Accept before this one got as far as the push
            return self.folder["merged"], None, []
        start, tip = self.borrow(scratch)
        if start == tip:
            return None, None, []
        modules = [x for x in k.git(scratch, "diff-tree", "-r", "--no-renames", start, tip).stdout.splitlines() if "160000" in x.split()[:2]]
        if modules:
            return None, f"the work changes the submodule {modules[0].split(chr(9))[-1]}, which Accept can't bring back", []
        if k.git(path, "remote", "get-url", "origin").returncode == 0:
            k.git(path, "fetch", "--no-tags", "origin", timeout=k.FETCH_TIMEOUT)
        ours, theirs = k.git_sha(path, f"refs/heads/{target}"), k.git_sha(path, f"refs/remotes/origin/{target}")
        if not ours:
            return None, f"the branch {target} isn't in {path} any more", []
        folder, why = k.folder_to_merge_in(path, target)
        if why:
            return None, why, []
        onto = ours
        if theirs and not k.is_ancestor(path, theirs, ours):
            if not k.is_ancestor(path, ours, theirs):
                return None, f"{target} here and {target} on origin both have commits that the other one doesn't have", []
            onto = theirs
        dirty = self.uncommitted(folder)
        result, conflicts = (replay(scratch, start, tip, onto) if self.folder["snapshot"] else (tip, []))
        if not conflicts:
            tree, conflicts = conflicts_of(k.git(scratch, "merge-tree", "--write-tree", "--name-only", "--no-messages", onto, result, timeout=COPIES_IN))
        if conflicts:
            mine = [name for name in conflicts if name in dirty]
            return None, self.in_the_way(folder, mine) if mine else None, conflicts
        if k.git(scratch, "rev-parse", f"{onto}^{{tree}}").stdout.strip() == tree:
            return None, None, []  # it is there already
        names = k.git(scratch, "diff-tree", "-r", "-z", "--name-only", "--no-renames", ours, tree).stdout.split("\0")
        mine = [name for name in names if name in dirty]
        if mine:
            return None, self.in_the_way(folder, mine), []
        must(k.git(scratch, "update-ref", "refs/heads/result", result), "git couldn't keep the commits")
        return result, k.files_in_the_way(scratch, folder, ours, tree), []

    @staticmethod
    def in_the_way(folder, names):
        return f"{folder} has changes you haven't committed in files that the work changes, too: {k.shorten(', '.join(names), 200)}. Commit them or undo them"

    @staticmethod
    def uncommitted(folder):
        items = k.git(folder, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", timeout=k.MERGE_TIMEOUT).stdout.split("\0")
        return {item[3:] for item in items if len(item) > 3}

    def merge(self, result, scratch):
        """Merges and pushes a prepared commit, as Accept does for any card. Returns why it couldn't, or None.
        `folder["merged"]` says whether it got into the target."""
        path, work = self.path, {"branch": self.folder["branch"], "target": self.folder["target"], "worktree": None, "tip": result}
        ref = f"refs/heads/{work['branch']}"
        if not self.folder.get("merged"):
            if k.git_sha(path, ref) not in (None, result):
                return f"{path} has another branch {work['branch']} by now"
            must(k.git(path, "fetch", "-q", "--no-tags", scratch, f"refs/heads/result:{ref}", timeout=COPIES_IN), f"git couldn't bring the commits into {path}")
        elif not k.git_sha(path, ref):
            k.git(path, "update-ref", ref, result)
        card = {"project": path, "work": work}
        why = k.merge_work(card)
        problems = k.work_problems(card, cleaned=False)
        if k.is_ancestor(path, result, f"refs/heads/{work['target']}"):
            self.folder["merged"] = result
        else:  # nothing was merged, so nothing stays
            k.git(path, "update-ref", "-d", ref)
        if why or problems:
            return why or "; ".join(problems)
        k.clean_up(path, work)
        return None

    def carry_over(self, old, scratch):
        """In a fresh copy: the work of the copy before it, when it still fits. Its branch and its start are
        there in any case, as BRANCH-before and START-before. Returns the conflicting files."""
        start, tip = old.borrow(scratch)
        self.push(scratch, f"refs/heads/work:refs/heads/{self.folder['branch']}-before", f"{START}:{START}-before")
        if start == tip:
            return []
        self.fetch(scratch, f"+{START}:{START}-fresh")
        result, conflicts = replay(scratch, start, tip, k.git_sha(scratch, f"{START}-fresh"))
        if not conflicts:
            self.push(scratch, f"{result}:{START}-result")
            must(self.git("reset", "-q", "--hard", result), "git couldn't put the earlier work on the fresh copy")
            self.git("update-ref", "-d", f"{START}-result")
        return conflicts


# Commits that nobody but the copy sees need no name of the user.
IDENTITY = {f"GIT_{who}_{what}": value for who in ("AUTHOR", "COMMITTER") for what, value in (("NAME", "Kanban"), ("EMAIL", "kanban@localhost"))}


def replay(repo, start, tip, onto):
    """The commits after `start` up to `tip`, made again on top of `onto` without touching a file. Returns
    (the last one, conflicting files). As one commit when they aren't a plain row."""
    log = must(k.git(repo, "rev-list", "--reverse", "--topo-order", "--parents", f"{start}..{tip}"), "git can't list the commits")
    rows, parent = [line.split() for line in log.splitlines()], start
    for row in rows:
        if row[1:] != [parent]:
            rows = None
            break
        parent = row[0]
    steps = [(row[1], row[0], [row[0]]) for row in rows] if rows else [(start, tip, [line.split()[0] for line in log.splitlines()])]
    new = onto
    for base, commit, told in steps:
        r = k.git(repo, "merge-tree", "--write-tree", "--name-only", "--no-messages", f"--merge-base={base}", new, commit, timeout=COPIES_IN)
        tree, conflicts = conflicts_of(r)
        if conflicts:
            return None, conflicts
        if k.git(repo, "rev-parse", f"{new}^{{tree}}").stdout.strip() == tree:
            continue
        name, email, date = must(k.git(repo, "log", "-1", "--format=%an%n%ae%n%aI", commit), "git can't read a commit").split("\n")
        said = "\n\n".join(k.git(repo, "log", "-1", "--format=%B", c).stdout.strip() for c in told)
        r = k.git(repo, "commit-tree", tree, "-p", new, "-m", said or "The work of the card",
                  env={"GIT_AUTHOR_NAME": name, "GIT_AUTHOR_EMAIL": email, "GIT_AUTHOR_DATE": date})
        new = must(r, "git couldn't make a commit again")
    return new, []


def of(folder, at, kept):
    return (Git if folder["git"] else Plain)(folder, at, kept)
