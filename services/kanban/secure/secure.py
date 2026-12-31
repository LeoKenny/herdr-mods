"""Secure cards: their sessions run in Docker, on copies of the user's folders.

Before Accept nothing in the container can start a program here, change the user's files or read other folders than those
that were copied. It has the internet, and Accept brings back what it made. So whatever a session could write is hostile here:
  git      never runs here on a copy, but in a container of its own without a network: Room.boxed(). Commits come out by
           git's protocol, into a repository that no session can reach
  files    of a copy are read while the card's container is paused: Room.still(). No link in them is followed
  home/    is prepared while no container runs, and a link in it is removed, never written through: real_folder()
  kanban   from inside knows this card only (AGENT_COMMANDS, KANBAN_CARD), and runs in no folder of a room
  tokens   stay here: Claude and git inside send their requests to Proxy, which adds them, for the few it lets through

Each card has a room, ~/.local/share/herdr-kanban/secure/CARD, outside every project:
  meta.json   which folders were copied, and how far the card is: see Room
  copies/N    the copies; the container has them at the paths of the originals
  kept/N      of a plain folder: what it was when it was copied
  before/     the copies before the last ones, when the originals had changed at Accept
  home/       the home folder in the container, with Claude's conversations
  io/s        the socket on which the container reaches `kanban`, for this card only
  io/p        the one on which it reaches Proxy
  still       a lock: see Room.turn()
  run.json    the session that runs now, under the lock `running`

`kanban secure-run SPACE CARD claude ...` is what a tab runs. It makes the copies and the container, starts Claude in
it, and answers `kanban` from inside for as long as Claude runs. The container ends with it, however it ends.
`k` is the kanban command (see secure() there).
"""

import base64
import contextlib
import csv
import fcntl
import hashlib
import http.client
import http.server
import io
import json
import os
import re
import shutil
import signal
import socket
import socketserver
import subprocess
import sys
import threading
import time

k = None       # set by whoever loads this, and `copies` with it
copies = None

HERE = os.path.dirname(os.path.abspath(__file__))
IMAGE = "herdr-kanban"
SPARE = 2 << 30          # bytes that stay free on the disk
SYSTEM = ("/bin", "/boot", "/dev", "/etc", "/kanban", "/lib", "/lib64", "/proc", "/root", "/run", "/sbin", "/sys", "/usr", "/var")
AGENT_COMMANDS = ("show", "edit", "step", "needs", "idea", "ideas", "session-text", "simple", "not-simple", "agree", "start", "ask",
                  "stuck", "review", "done", "hook")
PORT = 48377             # where the container has the proxy; also in kanban-in-box
LOGIN = "Run `kanban secure-login` in a terminal"


def data_home():
    return os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "herdr-kanban")


def rooms_folder():
    return os.path.join(data_home(), "secure")


def write_json(path, data, mode=0o600):
    remove_tree(path + ".new")
    fd = os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.flush()
        os.fsync(f.fileno())
    os.replace(path + ".new", path)


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def remove_tree(path):
    """Deletes what is at a path in a room, if anything, also when the session made something in it read-only.
    Of a link only the link goes."""

    def again(remove, name, _error):
        with contextlib.suppress(FileNotFoundError):
            os.chmod(os.path.dirname(name), 0o700)
            if os.path.isdir(name) and not os.path.islink(name):
                os.chmod(name, 0o700)
            remove(name) if remove in (os.unlink, os.rmdir, os.remove) else shutil.rmtree(name, ignore_errors=True)

    if os.path.islink(path) or os.path.lexists(path) and not os.path.isdir(path):
        os.unlink(path)
    elif os.path.lexists(path):
        shutil.rmtree(path, onerror=again)


def real_folder(at, *names):
    """A folder below one of a room that the container writes to. What isn't a folder on the way goes, above all a link,
    which would lead out of the room."""
    for name in names:
        at = os.path.join(at, name)
        if os.path.islink(at) or not os.path.isdir(at):
            remove_tree(at)
            os.mkdir(at, 0o700)
    return at


def docker(*args, timeout=60, **more):
    try:
        return subprocess.run(["docker", *args], capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, **more)
    except (OSError, subprocess.TimeoutExpired) as e:
        return subprocess.CompletedProcess(args, 1, "", str(e))


# --- The tokens ----------------------------------------------------------------------------------


def tokens_file():
    return os.path.join(data_home(), "tokens.json")


def tokens():
    found = read_json(tokens_file())
    return found if isinstance(found, dict) else {}


def login():
    """`kanban secure-login`: asks the user for the two tokens and keeps them, readable for this user only."""
    import getpass

    if os.environ.get("CLAUDECODE"):
        raise k.Refused("not-yours", "the user runs this in a terminal: it asks for tokens")
    saved = tokens()
    print("Secure cards use two tokens. They are kept in", tokens_file())
    print("\n1. Your Claude login. Run `claude setup-token` in another terminal and paste what it prints.")
    claude = getpass.getpass(f"   Claude token{' (Enter keeps the one that is there)' if saved.get('claude') else ''}: ").strip()
    print("\n2. A GitHub token that can only read: https://github.com/settings/personal-access-tokens/new")
    print("   Under Repository permissions give it Contents: Read-only, and nothing that writes.")
    git = getpass.getpass(f"   GitHub token{' (Enter keeps the one that is there)' if saved.get('git') else ' (Enter: none, for projects without a remote)'}: ").strip()
    check_tokens(claude, git)
    saved.update({name: value for name, value in (("claude", claude), ("git", git)) if value})
    os.makedirs(data_home(), mode=0o700, exist_ok=True)
    write_json(tokens_file(), saved)
    return "Saved." if saved.get("claude") else "Saved, but without a Claude token no secure card can start."


def check_tokens(claude, git):
    if claude and not re.fullmatch(r"sk-ant-oat\S+", claude):
        raise k.Refused("bad-token", "that isn't what `claude setup-token` prints: it starts with sk-ant-oat")
    if git and not re.fullmatch(r"github_pat_\w+", git):
        raise k.Refused("bad-token", "that isn't a fine-grained GitHub token: it starts with github_pat_. A classic one can also write")


# --- The folders of a card -----------------------------------------------------------------------


def folder_root(path):
    """What is copied for a folder: the whole repository it is in, or else the folder itself."""
    path = os.path.realpath(path)
    if not k.is_repo(path):
        return path, False
    top = os.path.realpath(k.git(path, "rev-parse", "--show-toplevel").stdout.strip())
    if top != path and k.git(path, "check-ignore", "-q", path).returncode == 0:
        return path, False  # a folder that the repository around it doesn't want
    return top, True


def card_folders(board, card):
    """The folders to copy, the project first, and the folder that the session starts in. Refused with why not."""
    names = [k.folder_of(board, card), *(card.get("folders") or [])]
    found = []
    home = os.path.realpath(os.path.expanduser("~"))
    for name in names:
        if not os.path.isdir(name):
            raise k.Refused("no-folder", f"{name} isn't a folder")
        root, git = folder_root(name)
        if f"{home}/".startswith(root.rstrip("/") + "/"):
            raise k.Refused("too-much", f"a secure card copies its folders, and {root} is your home folder or more. Choose the project's folder on the card")
        if any(f"{root}/".startswith(f"{s}/") for s in SYSTEM):
            raise k.Refused("system-folder", f"{root} is a folder of the system, which a secure card can't copy")
        if root in [f["path"] for f in found]:
            continue
        found.append({"path": root, "git": git})
    for a in found:
        for b in found:
            if a is not b and b["path"].startswith(a["path"] + "/"):
                raise k.Refused("nested", f"{b['path']} is inside {a['path']}, so it is copied already. Take one of them off the card")
    return found, os.path.realpath(names[0])


def docker_answers():
    r = docker("version", "--format", "{{.Server.Version}}", timeout=20)
    if r.returncode:
        why = (r.stderr.strip().splitlines() or ["it isn't installed"])[-1]
        raise k.Refused("no-docker", f"a secure card needs Docker, which doesn't answer: {k.shorten(why, 200)}")


def ready(board, card):
    """Refuses with the reason why a secure card can't start."""
    if not sys.platform.startswith("linux"):
        raise k.Refused("not-here", "secure cards work on Linux and WSL only")
    docker_answers()
    if not tokens().get("claude"):
        raise k.Refused("no-token", f"a secure card needs a Claude token of its own. {LOGIN}")
    folders, _ = card_folders(board, card)
    gits = [f["path"] for f in folders if f["git"]]
    if gits:
        version = re.search(r"(\d+)\.(\d+)", k.git(gits[0], "version").stdout)
        if not version or (int(version[1]), int(version[2])) < (2, 40):
            raise k.Refused("old-git", "a secure card in a git project needs git 2.40 or newer")
    if not tokens().get("git") and any(k.git(path, "remote").stdout.strip() for path in gits):
        raise k.Refused("no-token", f"a secure card in a project with a remote needs a GitHub token that can only read. {LOGIN}")


def argv(space, card_id):
    """What a tab runs in front of `claude ...`."""
    return [sys.executable, "-I", os.path.abspath(k.__file__), "secure-run", space, str(card_id)]


# --- The room of a card --------------------------------------------------------------------------


class Room:
    """`meta`: { space, card, folders, cwd, begun, applied }. `folders` are those that were copied, each
    { path, git, left_out, and for git: branch, target, snapshot, merged }. `begun`: the work has started on these
    copies, so they are kept. `applied`: Accept brought the work back."""

    def __init__(self, space, card_id):
        self.space, self.card_id = space, card_id
        self.name = k.worktree_name(space, card_id)
        self.at = os.path.join(rooms_folder(), self.name)
        self.meta = read_json(self.path("meta.json")) or {"space": space, "card": card_id, "folders": [], "cwd": None, "begun": False, "applied": False}
        if (self.meta["space"], self.meta["card"]) != (space, card_id):
            raise k.Refused("taken", f"{self.at} belongs to a card of another space")
        self.container = f"{IMAGE}-{self.name}"

    def path(self, *names):
        return os.path.join(self.at, *names)

    def save(self):
        os.makedirs(self.at, mode=0o700, exist_ok=True)
        write_json(self.path("meta.json"), self.meta)

    @property
    def begun(self):
        return bool(self.meta["begun"] and not self.meta["applied"])

    def folders(self, base=""):
        return [copies.of(f, self.path(base, "copies", str(i)), self.path(base, "kept", str(i))) for i, f in enumerate(self.meta["folders"])]

    # Making the copies.

    def make(self, board, card, say, base=""):
        """Copies the card's folders to `base` in the room. Returns the new `folders`; meta is not changed."""
        found, cwd = card_folders(board, card)
        total = 0
        for folder in found:
            size, files = copies.of(folder, None, None).size()
            total += size
            say(f"Copying {folder['path']} ({size / 1e6:,.0f} MB, {files:,} files)")
        os.makedirs(self.at, mode=0o700, exist_ok=True)
        free = shutil.disk_usage(self.at).free
        if total + SPARE > free:
            raise k.Refused("no-space", f"the copies need {total / 1e9:.1f} GB, and only {free / 1e9:.1f} GB are free")
        for part in ("copies", "kept"):
            remove_tree(self.path(base, part))
        for i, folder in enumerate(found):
            c = copies.of(folder, self.path(base, "copies", str(i)), self.path(base, "kept", str(i)))
            c.make(*([self.name] if folder["git"] else []))
        return found, cwd

    def refresh(self, board, card, say):
        """Copies again after the originals changed. Of the work so far what still fits is put on the fresh copies; the
        old ones are in `before`. Returns what the session has to combine by hand, as text.

        The container keeps running: it has the folders themselves, so only what is in them changes.
        """
        old = self.folders()
        remove_tree(self.path("fresh"))
        try:
            found, cwd = self.make(board, card, say, "fresh")
            by_path = {c.path: c for c in (copies.of(f, self.path("fresh", "copies", str(i)), self.path("fresh", "kept", str(i))) for i, f in enumerate(found))}
            left = []
            with self.boxed(old, fresh=by_path.values()):
                for i, was in enumerate(old):
                    new = by_path.get(was.path)
                    if new is None or was.folder["git"] != new.folder["git"]:
                        raise k.Refused("other-folders", f"{was.path} isn't what it was when it was copied: a repository came or went there")
                    if was.folder["git"]:
                        conflicts = new.carry_over(was, self.path("scratch", str(i)))
                    else:
                        found_ready, conflicts = was.check(was.changes())
                        was.bring(found_ready, self.path("undo"), new.at)
                    if conflicts:
                        left.append(f"{was.path}: {k.shorten(', '.join(conflicts), 600)}. " + (
                            f"Your earlier commits are on {new.folder['branch']}-before, from {copies.START}-before on"
                            if was.folder["git"] else f"Your earlier version is in /kanban/before/{i}, and small files as they were before it in /kanban/before-kept/{i}/files"))
        except BaseException:
            remove_tree(self.path("fresh"))
            raise
        # The folders that are mounted stay, and get other contents.
        for part, before in (("copies", "before"), ("kept", "before-kept")):
            os.makedirs(self.path(before), exist_ok=True)
            for name in os.listdir(self.path(before)):
                remove_tree(self.path(before, name))
            for i in range(len(old)):
                move_contents(self.path(part, str(i)), self.path(before, str(i)))
                move_contents(self.path("fresh", part, str(i)), self.path(part, str(i)))
        remove_tree(self.path("fresh"))
        self.meta.update({"folders": found, "cwd": cwd})
        self.save()
        return "\n".join(left)

    # Which session runs.

    @contextlib.contextmanager
    def running(self, session, terminal, wait=20):
        """Held while a session of this card runs. One that runs already is ended: a card has one container."""
        os.makedirs(self.at, mode=0o700, exist_ok=True)
        with open(self.path("running"), "a") as lock:
            end, told = time.monotonic() + wait, False
            while True:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    other = read_json(self.path("run.json")) or {}
                    if not told and k.alive(other.get("pid")):
                        os.kill(other["pid"], signal.SIGTERM)
                        told = True
                    if time.monotonic() > end:
                        raise k.Refused("running", "another session of this card is still running")
                    time.sleep(0.2)
            write_json(self.path("run.json"), {"pid": os.getpid(), "session": session, "terminal": terminal})
            try:
                yield
            finally:
                with contextlib.suppress(FileNotFoundError):
                    os.unlink(self.path("run.json"))

    # Looking at what the container made.

    @contextlib.contextmanager
    def turn(self):
        """Held by one that has the container stand still, and while it is started."""
        with open(self.path("still"), "a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    @contextlib.contextmanager
    def still(self):
        """The card's container stands still meanwhile: it can't put a link where a file or folder was just looked at."""
        docker_answers()
        with self.turn():
            r = docker("pause", self.container)
            try:
                if docker("container", "inspect", "--format", "{{.State.Status}}", self.container).stdout.strip() == "running":
                    raise k.Refused("running", f"the card's container couldn't be paused: {k.shorten(r.stderr.strip(), 200)}. Close its session and try again")
                yield
            finally:
                docker("unpause", self.container)

    @contextlib.contextmanager
    def boxed(self, folders, fresh=()):
        """Runs a container for git on these copies, which only reads them, and on `fresh` ones, which it changes. Git in a
        copy can be set up to start any program: here that one finds the copies, no network, and an end with the look."""
        folders, fresh = list(folders), [c for c in fresh if c.folder["git"]]
        mounts = [(at, True) for c in folders for at in ([c.at] if c.folder["git"] else [c.at, c.kept])] + [(c.at, False) for c in fresh]
        image = docker("container", "inspect", "--format", "{{.Image}}", self.container).stdout.strip() \
            or image_for(self.meta["folders"][0]["path"], lambda text: None)
        r = docker("run", "-d", "--rm", "--init", "--network", "none", "--user", f"{os.getuid()}:{os.getgid()}", "--cap-drop", "ALL",
                   "--security-opt", "no-new-privileges", "--pids-limit", "8192", "--env", "HOME=/tmp", "--env", "GIT_OPTIONAL_LOCKS=0",
                   *[x for at, read_only in mounts for x in mount(at, at, read_only)], "--entrypoint", "sleep", image, "4h", timeout=120)
        if r.returncode:
            raise k.Refused("no-container", f"Docker couldn't make the container that looks at the copies: {k.shorten(r.stderr.strip(), 300)}")
        box = r.stdout.strip()
        try:
            for c in (*folders, *fresh):
                c.box = ("docker", "exec", "-i", box)
            yield
        finally:
            for c in (*folders, *fresh):
                c.box = None
            docker("rm", "-f", box)

    # Cleaning up.

    def drop_container(self):
        docker("rm", "-f", self.container)

    def empty(self):
        """After Accept: the container and everything but the conversations goes."""
        self.drop_container()
        for name in os.listdir(self.at) if os.path.isdir(self.at) else []:
            if name not in ("meta.json", "home", "running", "run.json"):
                remove_tree(self.path(name))
        for name in k.names(self.path("home")):
            if name != ".claude":
                remove_tree(self.path("home", name))


def move_contents(source, target):
    os.makedirs(target, exist_ok=True)
    for name in k.names(source):
        os.rename(os.path.join(source, name), os.path.join(target, name))


def room_of(space, card_id):
    """The room of a card that has one, else None."""
    room = Room(space, card_id)
    return room if os.path.exists(room.path("meta.json")) else None


def room_around(path):
    """The room that a path is in, by the path alone; None outside of them. The container writes to most of it."""
    name = os.path.relpath(path, os.path.realpath(rooms_folder())).split(os.sep)[0]
    return None if name in (".", "..") else os.path.join(os.path.realpath(rooms_folder()), name)


def leads_out(path, real):
    """Whether a path in a room is really somewhere else, by a link that the container made. `real` is where it is."""
    room = room_around(os.path.join(os.path.realpath(rooms_folder()), os.path.relpath(path, rooms_folder())))
    return bool(room) and room_around(real) != room


def begun(space, card):
    room = room_of(space, card["id"]) if card.get("secure") else None
    return bool(room and room.begun)


def runs():
    """What runs in every room: [{ pid, session, terminal }]."""
    found = [read_json(os.path.join(rooms_folder(), name, "run.json")) for name in k.names(rooms_folder())]
    return [r for r in found if isinstance(r, dict) and k.alive(r.get("pid"))]


def claude_homes():
    return [os.path.join(rooms_folder(), name, "home", ".claude") for name in k.names(rooms_folder())]


def clean(space, card_id):
    """The card was deleted: everything of it goes."""
    room = room_of(space, card_id)
    if room:
        room.drop_container()
        remove_tree(room.at)


# --- The images ----------------------------------------------------------------------------------


def digest(*parts):
    h = hashlib.sha256()
    for part in parts:
        data = part if isinstance(part, bytes) else str(part).encode()
        h.update(len(data).to_bytes(8, "big") + data)
    return h.hexdigest()[:12]


def contents(folder):
    """The files of a folder as bytes, for digest()."""
    found = []
    for name in copies.walk(folder):
        path = os.path.join(folder, name)
        if os.path.isfile(path):
            with open(path, "rb") as f:
                found += [name, f.read()]
    return found


def claude_version():
    try:
        r = subprocess.run(["claude", "--version"], capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL)
        return re.match(r"\d+\.\d+\.\d+", r.stdout)[0]
    except (OSError, subprocess.TimeoutExpired, TypeError):
        return "latest"


def build(tag, folder, say, **build_args):
    """Builds an image that isn't there. Returns whether it had to."""
    if docker("image", "inspect", tag).returncode == 0:
        return False
    say(f"Building the image {tag}. This is needed once and takes a few minutes")
    r = subprocess.run(["docker", "build", "-t", tag, *[x for name, value in build_args.items() for x in ("--build-arg", f"{name}={value}")], folder],
                       stdin=subprocess.DEVNULL)
    if r.returncode:
        raise k.Refused("no-image", f"Docker couldn't build the image from {folder}/Dockerfile. The card's tab says why")
    return True


def image_for(project, say):
    """The image a new container is made from: the shared one, or the project's own on top of it."""
    version = claude_version()
    with open(os.path.join(HERE, "Dockerfile"), "rb") as f, open(os.path.join(HERE, "kanban-in-box"), "rb") as g:
        base = f"{IMAGE}:base-{digest(f.read(), g.read(), os.getuid(), os.getgid(), version)}"
    if build(base, HERE, say, BOX_UID=os.getuid(), BOX_GID=os.getgid(), CLAUDE_VERSION=version):
        for old in docker("image", "ls", "--format", "{{.Repository}}:{{.Tag}}", IMAGE).stdout.split():
            if old != base:
                docker("image", "rm", old)  # refused while a card's container is made from it
    own = os.path.join(project, ".kanban")
    if not os.path.isfile(os.path.join(own, "Dockerfile")):
        return base
    tag = f"{IMAGE}:own-{digest(base, *contents(own))}"
    build(tag, own, say, BASE=base)
    return tag


# --- The container -------------------------------------------------------------------------------


def mount(source, target, read_only=False):
    line = io.StringIO()  # as CSV, for a path with a comma in it
    csv.writer(line, lineterminator="").writerow(["type=bind", f"src={source}", f"dst={target}", *(["readonly"] if read_only else [])])
    return ["--mount", line.getvalue()]


def images(room):
    """The folder with the card's images, the user's own. The container only reads it, and sees what is added later."""
    return k.Store(k.boards_folder()).images(room.space, room.card_id)


def container_args(room, image):
    """Everything the container is made with. The originals aren't in it, nor is any other folder of the
    user but the images of this card."""
    home = os.path.expanduser("~")
    mounts = [(room.path("home"), home, False)]
    mounts += [(c.at, c.path, False) for c in room.folders()]
    mounts += [(room.path("io"), "/kanban/io", False), (room.path("before"), "/kanban/before", True), (room.path("before-kept"), "/kanban/before-kept", True)]
    mounts += [(images(room), "/kanban/images", True)]
    return ["--init", "--user", f"{os.getuid()}:{os.getgid()}", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--pids-limit", "8192", "--shm-size", "1g", "--hostname", room.name, "--workdir", room.meta["cwd"],
            "--env", f"HOME={home}", "--env", f"TZ={time_zone()}",
            # Claude wants a token to start. This one is worth nothing: Proxy puts the real one in its place.
            "--env", f"ANTHROPIC_BASE_URL=http://127.0.0.1:{PORT}/anthropic", "--env", "CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-kept-outside-the-container",
            *[x for m in mounts for x in mount(*m)], "--entrypoint", "kanban", image, "hold"]


def time_zone():
    return os.environ.get("TZ") or os.path.realpath("/etc/localtime").partition("zoneinfo/")[2] or "UTC"


def prepare_container(room, say):
    label = docker("container", "inspect", "--format", '{{index .Config.Labels "herdr-kanban"}}', room.container)
    if label.returncode == 0:  # left from a session that was cut off
        r = docker("stop", "-t", "2", room.container)
        if r.returncode:
            raise k.Refused("no-container", f"Docker couldn't stop the container of the session before: {k.shorten(r.stderr.strip(), 300)}")
    for name in ("home", "io", "before", "before-kept"):
        os.makedirs(room.path(name), mode=0o700, exist_ok=True)
    os.makedirs(images(room), mode=0o700, exist_ok=True)
    # The places of mounts below another one. Docker would make them as root.
    home = os.path.realpath(os.path.expanduser("~"))
    for c in room.folders():
        if c.path.startswith(home + "/"):
            real_folder(room.path("home"), *os.path.relpath(c.path, home).split(os.sep))
    project = room.meta["folders"][0]["path"]
    own = os.path.join(project, ".kanban")
    made_of = digest(json.dumps(container_args(room, "")), *(contents(own) if os.path.isdir(own) else []))
    if label.returncode == 0 and label.stdout.strip() == made_of:
        return
    room.drop_container()
    image = image_for(project, say)
    r = docker("create", "--name", room.container, "--label", f"herdr-kanban={made_of}", *container_args(room, image), timeout=120)
    if r.returncode:
        raise k.Refused("no-container", f"Docker couldn't make the container: {k.shorten(r.stderr.strip(), 300)}")


# What the container's Claude takes from the user's own settings. Hooks, plugins and permissions stay out: they name
# programs and folders that aren't there.
SETTINGS = ("model", "effortLevel", "modelSettings", "attribution", "theme", "autoMode", "language", "outputStyle", "alwaysThinkingEnabled")
HOOKS = {"SessionStart": "startup|resume|clear", "UserPromptSubmit": None, "PreToolUse": "AskUserQuestion", "PostToolUse": None,
         "PostToolUseFailure": None, "Notification": "permission_prompt", "Stop": None, "StopFailure": None}


def prepare_home(room):
    """The home folder in the container: the user's CLAUDE.md and skills as copies, and settings of its own.

    The session before could leave links in it. Its container has ended; what is written here is removed first."""
    user, mine = k.claude_home(), real_folder(room.path("home"), ".claude")
    settings = read_json(os.path.join(user, "settings.json")) or {}
    hook = {"type": "command", "command": "kanban hook", "timeout": 30}
    write_json(os.path.join(mine, "settings.json"), {
        **{name: settings[name] for name in SETTINGS if name in settings},
        "hooks": {event: [{**({"matcher": matcher} if matcher else {}), "hooks": [hook]}] for event, matcher in HOOKS.items()}})
    if os.path.isfile(os.path.join(user, "CLAUDE.md")):
        remove_tree(os.path.join(mine, "CLAUDE.md"))
        shutil.copyfile(os.path.join(user, "CLAUDE.md"), os.path.join(mine, "CLAUDE.md"))
    remove_tree(os.path.join(mine, "skills"))
    os.makedirs(os.path.join(mine, "skills"))
    for name in k.names(os.path.join(user, "skills")):
        folder = os.path.join(user, "skills", name)
        if os.path.isfile(os.path.join(folder, "SKILL.md")):  # what a link points to is copied
            shutil.copytree(folder, os.path.join(mine, "skills", name), ignore_dangling_symlinks=True)
    # Without this Claude asks for a theme, and whether it may work in the folder.
    kept = room.path("home", ".claude.json")
    state = (None if os.path.islink(kept) else read_json(kept)) or {}
    state.update({"hasCompletedOnboarding": True, "hasSeenAutoModeEntryWarning": True})
    for folder in {room.meta["cwd"], *(f["path"] for f in room.meta["folders"])}:
        state.setdefault("projects", {}).setdefault(folder, {})["hasTrustDialogAccepted"] = True
    write_json(kept, state)
    # The user's name for commits, and GitHub through Proxy, also for addresses that would use an SSH key.
    lines = ["[safe]\n\tdirectory = *", "[init]\n\tdefaultBranch = main", f'[url "http://127.0.0.1:{PORT}/github/"]\n'
             + "\n".join(f"\tinsteadOf = {address}" for address in ("https://github.com/", "git@github.com:", "ssh://git@github.com/"))]
    project = room.meta["folders"][0]["path"]
    who = {name: k.git(project, "config", f"user.{name}").stdout.strip() for name in ("name", "email")}
    lines.append("[user]\n" + "\n".join(f"\t{name} = {json.dumps(value, ensure_ascii=False)}" for name, value in who.items() if value))
    remove_tree(room.path("home", ".gitconfig"))
    with open(room.path("home", ".gitconfig"), "x", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


# --- The proxy that has the tokens ---------------------------------------------------------------


BODY = 64 << 20          # bytes of a request; Anthropic takes 32 MB
HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"}
OURS = HOP | {"host", "content-length", "expect", "authorization", "x-api-key", "cookie"}
REPO = r"/(?!\.)[\w.-]+/(?!\.)[\w.-]+"


def way_out(method, path):
    """Where a request from the container goes, as (host, path, Authorization); None when it goes nowhere. Only what a session
    needs: questions to Claude, and reading a repository, as a push is another address."""
    saved = tokens()
    if (method == "POST" and re.fullmatch(r"/anthropic/v1/messages(/count_tokens)?(\?[\w=&.-]*)?", path)) \
            or (method in ("GET", "HEAD") and re.fullmatch(r"/anthropic/(v1/models(/[\w.-]+)?(\?[\w=&.-]*)?|api/hello)", path)):
        return "api.anthropic.com", path.removeprefix("/anthropic"), f"Bearer {saved.get('claude')}"
    if (method == "GET" and re.fullmatch(rf"/github{REPO}/info/refs\?service=git-upload-pack", path)) \
            or (method == "POST" and re.fullmatch(rf"/github{REPO}/git-upload-pack", path)):
        user = base64.b64encode(f"x-access-token:{saved['git']}".encode()).decode() if saved.get("git") else None
        return "github.com", path.removeprefix("/github"), user and f"Basic {user}"
    return None


class Forward(http.server.BaseHTTPRequestHandler):
    """One request of the container. Its own idea of who it is, is dropped."""

    protocol_version = "HTTP/1.1"

    def log_message(self, *_args):  # the terminal is Claude's
        pass

    def body(self):
        """What came with the request; None when it can't be read or is too much."""
        if "chunked" not in self.headers.get("Transfer-Encoding", "").lower():
            size = self.headers.get("Content-Length", "0")
            return self.rfile.read(int(size)) if re.fullmatch(r"\d{1,9}", size) and int(size) <= BODY else None
        parts, total = [], 0
        while True:
            line = self.rfile.readline(100).split(b";")[0].strip()
            if not re.fullmatch(rb"[0-9a-fA-F]{1,8}", line):
                return None
            size = int(line, 16)
            total += size
            if total > BODY:
                return None
            if not size:
                while self.rfile.readline(1 << 16).strip():  # trailers
                    pass
                return b"".join(parts)
            parts.append(self.rfile.read(size))
            self.rfile.readline(10)

    def forward(self):
        self.close_connection = True
        to, body = way_out(self.command, self.path), self.body()
        if not to or body is None:
            return self.say(403, "kanban: this isn't let out of the container of a secure card: only questions to Claude and reading from GitHub are")
        host, path, who = to
        headers = {name: value for name, value in self.headers.items() if name.lower() not in OURS}
        if who:
            headers["Authorization"] = who
        there = http.client.HTTPSConnection(host, timeout=900)
        try:
            there.request(self.command, path, body=body if self.command == "POST" else None, headers=headers)
            answer = there.getresponse()
        except (OSError, http.client.HTTPException, ValueError) as e:
            there.close()
            return self.say(502, f"kanban: {host} can't be reached: {type(e).__name__}")
        with contextlib.closing(there):
            self.send_response_only(answer.status, answer.reason)
            for name, value in answer.getheaders():
                if name.lower() == "location":  # a repository that was renamed
                    value = value.replace("https://github.com/", f"http://127.0.0.1:{PORT}/github/")
                if name.lower() not in HOP | {"set-cookie"}:
                    self.send_header(name, value)
            self.send_header("Connection", "close")
            self.end_headers()
            while data := answer.read1(1 << 16):  # as it comes: Claude shows it while it is written
                self.wfile.write(data)

    do_GET = do_HEAD = do_POST = forward

    def say(self, code, text):
        data = text.encode()
        self.send_response_only(code)
        for name, value in (("Content-Type", "text/plain"), ("Content-Length", str(len(data))), ("Connection", "close")):
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)


class Proxy(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    """Takes the container's requests to Anthropic and GitHub, and adds the user's tokens, which so never get into it."""

    daemon_threads = True
    request_queue_size = 64

    def __init__(self, room):
        path = room.path("io", "p")
        os.makedirs(room.path("io"), mode=0o700, exist_ok=True)
        remove_tree(path)
        super().__init__(path, Forward)
        os.chmod(path, 0o600)
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def handle_error(self, request, client_address):  # a side that went away; the terminal is Claude's
        pass

    def close(self):
        self.shutdown()
        self.server_close()


# --- `kanban` from inside ------------------------------------------------------------------------


class Broker:
    """Answers the container's `kanban`, each time with the real command, which then knows this card only."""

    def __init__(self, store, room, terminal):
        self.store, self.room, self.terminal = store, room, terminal
        self.path = room.path("io", "s")
        os.makedirs(room.path("io"), mode=0o700, exist_ok=True)
        with contextlib.suppress(FileNotFoundError):
            os.unlink(self.path)
        self.socket = socket.socket(socket.AF_UNIX)
        self.socket.bind(self.path)
        os.chmod(self.path, 0o600)
        self.socket.listen(64)
        self.open = []
        threading.Thread(target=self.serve, daemon=True).start()

    def close(self):
        self.socket.close()
        for c in self.open:
            with contextlib.suppress(OSError):
                c.shutdown(socket.SHUT_RDWR)

    def serve(self):
        while True:
            try:
                connection, _ = self.socket.accept()
            except OSError:
                return
            threading.Thread(target=self.talk, args=(connection,), daemon=True).start()

    def talk(self, connection):
        with connection, connection.makefile("rb") as f, contextlib.suppress(OSError):
            try:
                request = json.loads(f.readline(64 << 20))
                if request.get("hold"):  # the container lives as long as this stays open
                    self.open.append(connection)
                    f.read()
                    return
                answer = self.answer(request)
            except Exception as e:
                answer = {"stdout": "", "stderr": f"kanban: {e}\n", "code": 1}
            connection.sendall(json.dumps(answer).encode())

    def answer(self, request):
        args, stdin = [str(a) for a in request["args"]], str(request.get("stdin") or "")
        session = request.get("session")
        command = next((a for a in args if not a.startswith("-")), "show")
        if command not in AGENT_COMMANDS:
            return {"stdout": "", "stderr": f"kanban: `kanban {command}` isn't for a session of a card; run `kanban` to see yours\n", "code": 1}
        if command == "hook":
            event = json.loads(stdin)
            session = event.get("session_id") or session
            back = self.not_yet(event)
            if back:
                return {"stdout": json.dumps({"decision": "block", "reason": back}), "stderr": "", "code": 0}
        here = str(request.get("cwd") or "/")
        if not os.path.isdir(here) or room_around(os.path.realpath(here)):  # git may run there, and not in a copy
            here = "/"
        r = subprocess.run([sys.executable, "-I", os.path.abspath(k.__file__), *args], input=stdin, capture_output=True, text=True, timeout=120,
                           cwd=here, env={
                               **{name: value for name, value in os.environ.items() if name not in ("CLAUDE_CODE_SESSION_ID", "HC_TERMINAL_ID")},
                               "CLAUDECODE": "1", "CLAUDE_CONFIG_DIR": self.room.path("home", ".claude"), "KANBAN_CARD": f"{self.room.space}:{self.room.card_id}",
                               **({"HC_TERMINAL_ID": self.terminal} if self.terminal else {}), **({"CLAUDE_CODE_SESSION_ID": session} if session else {})})
        if command == "hook":
            self.heard(event, session)
        return {"stdout": r.stdout, "stderr": r.stderr, "code": r.returncode}

    def heard(self, event, session):
        """Keeps which conversation runs, after a /clear, and that the work began in a session that planned it."""
        if event.get("hook_event_name") == "SessionStart":
            run = read_json(self.room.path("run.json"))
            if run and run["session"] != session:
                write_json(self.room.path("run.json"), {**run, "session": session})
        elif event.get("hook_event_name") == "UserPromptSubmit":
            room = Room(self.room.space, self.room.card_id)
            card = k.card_of(self.store.load(room.space), room.card_id)
            if card and at_work(card):
                begin(self.store, room, card)

    def not_yet(self, event):
        """Why a session that stops isn't finished: only commits are brought back. Said once for each stop."""
        if event.get("hook_event_name") != "Stop" or event.get("stop_hook_active") or event.get("background_tasks") or event.get("session_crons"):
            return None
        card = k.card_of(self.store.load(self.room.space), self.room.card_id)
        if not card or card["column"] != "executing" or not at_work(card) or not all(s["done"] for s in card["checklist"]):
            return None
        room = Room(self.room.space, self.room.card_id)
        gits = [c for c in room.folders() if c.folder["git"]]
        if not gits:
            return None
        try:
            with room.boxed(gits):
                left = [why for why in (c.unfinished() for c in gits) if why]
        except k.Refused:
            return None  # Accept looks again, and says why it can't
        return f"This card would go to Review now, but Accept can't bring this back: {'; '.join(left)}. " \
               "Commit what belongs to the work and delete the rest, then finish with the same message as before." if left else None


def begin(store, room, card):
    """From now on the copies hold work, so no start makes them again. The card gets the branch of it."""
    if room.begun:
        return
    room.meta["begun"] = True
    room.save()
    project = room.meta["folders"][0]
    if project["git"]:
        with store.edit(room.space) as board:
            card = k.find(board, room.card_id)
            card["work"] = {"branch": project["branch"], "target": project["target"], "worktree": None, "tip": None}


def at_work(card):
    """Whether what the card's session does now is the work itself, and not planning it."""
    return card["column"] in ("executing", "stuck", "review") and not card.get("queued") and not k.looking(card)


# --- Running a session ---------------------------------------------------------------------------


def report(state, text=""):
    """Tells Herdr what this terminal does, as Claude does it later."""
    if sys.stdout.isatty():
        more = f":app=kanban:msg={re.sub(r'[^A-Za-z0-9 .,]', ' ', text)[:80]}" if text else ""
        sys.stdout.write(f"\x1b]7501;state={state}{more}\x1b\\")
        sys.stdout.flush()


def claude_args(given):
    """Claude's arguments for the container: always in auto mode, and without a worktree, as it has a copy."""
    args, skip = [], False
    for arg in given:
        if skip:
            skip = False
        elif arg in ("--permission-mode", "--worktree", "-w"):
            skip = True
        elif not arg.startswith(("--permission-mode=", "--worktree=", "--dangerously-skip-permissions", "--allow-dangerously-skip-permissions")):
            args.append(arg)
    return [args[0], "--permission-mode=auto", *args[1:]]


def session_of(args):
    return next((args[i + 1] for i, a in enumerate(args[:-1]) if a in ("--session-id", "--resume")), None)


def run(store, space, card_id, given):
    """`kanban secure-run`: a card's session, from the copies to the end of Claude. Never outside the container."""
    session, terminal = session_of(given), os.environ.get("HC_TERMINAL_ID") or None

    def say(text):
        print(f"{text} …", flush=True)
        report("working", text)

    def ended(number, _frame):
        if number == signal.SIGTERM:
            print("\nEnded: another session of this card starts.", file=sys.stderr)
        raise SystemExit(0)

    for name in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(name, ended)
    was_begun = False
    try:
        board = store.load(space)
        card = k.find(board, card_id)
        if not card.get("secure"):
            raise k.Refused("not-secure", f"card #{card_id} isn't a secure card")
        room = Room(space, card_id)
        with room.running(session, terminal):
            ready(board, card)
            room = Room(space, card_id)  # as the session before this one left it
            was_begun = room.begun
            if not was_begun:
                make_copies(store, room, board, card, say)
            say("Starting the container")
            prepare_container(room, say)
            prepare_home(room)
            return in_container(store, room, terminal, card, claude_args(given))
    except (k.Refused, OSError, subprocess.SubprocessError, KeyboardInterrupt) as e:
        report("clear")
        why = "you stopped it" if isinstance(e, KeyboardInterrupt) else str(e)
        print(f"\nThis secure card couldn't be started: {why}", file=sys.stderr)
        not_started(store, space, card_id, session, why, undo=not was_begun)
        return 1


def make_copies(store, room, board, card, say):
    """Fresh copies: the work hasn't begun, or the work before was accepted."""
    room.drop_container()
    for name in ("before", "before-kept", "undo", "scratch.git", "fresh"):
        remove_tree(room.path(name))
    folders, cwd = room.make(board, card, say)
    room.meta.update({"folders": folders, "cwd": cwd, "begun": False, "applied": False})
    room.save()
    with store.edit(room.space) as board:
        k.find(board, room.card_id)["copies"] = room.at


def in_container(store, room, terminal, card, args):
    broker, proxy = Broker(store, room, terminal), Proxy(room)
    try:
        with room.turn():
            r = docker("start", room.container)
        if r.returncode:
            raise k.Refused("no-container", f"Docker couldn't start the container: {k.shorten(r.stderr.strip(), 300)}")
        if at_work(card):
            begin(store, room, card)
        report("clear")
        passed = [name for name in ("TERM", "COLORTERM", "TERM_PROGRAM", "TERM_PROGRAM_VERSION") if os.environ.get(name)]
        claude = subprocess.Popen(["docker", "exec", *(["-it"] if sys.stdin.isatty() else ["-i"]), *[x for name in passed for x in ("--env", name)],
                                   "--workdir", room.meta["cwd"], room.container, *args])
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        try:
            return claude.wait()
        finally:
            if claude.poll() is None:
                claude.terminate()
    finally:
        broker.close()  # `kanban hold` ends, and the container with it
        docker("stop", "-t", "3", room.container)
        proxy.close()


def not_started(store, space, card_id, session, why, undo):
    """The card says why its session isn't there: a card in Executing goes to Stuck."""
    with contextlib.suppress(k.Refused):
        with store.edit(space) as board:
            card = k.card_of(board, card_id)
            if card and card["column"] == "executing" and (card.get("session") or {}).get("id") == session:
                k.start_failed(board, card, why, undo=undo)


# --- What the session is told --------------------------------------------------------------------


def work_text(space, card):
    """What a session has to know about working on copies. Where it differs from the usual text, this counts."""
    room = room_of(space, card["id"])
    if not room or not room.meta["folders"]:
        return ""
    lines = ["This is a secure card: you work in a container, on copies that have the paths of the originals. The user's own",
             "files change only at Accept. What you install is gone afterwards. Where this differs from the text above, this counts."]
    for c in room.folders():
        if c.folder["git"]:
            lines.append(f"  {c.path} (git): commit your work on the branch {c.folder['branch']}, which is checked out. Only its commits are brought back,")
            lines.append(f"    into {c.folder['target']}: no other branch, no file that git ignores. Don't merge and don't push; you can fetch.")
            if c.folder["snapshot"]:
                lines.append(f"    Its first commit, \"{copies.AS_IT_WAS}\", holds the user's own unfinished changes.")
                lines.append("    It is never brought back, so don't amend it, squash it or build anything from it into your commits.")
        else:
            lines.append(f"  {c.path} (no git): its files are brought back as they are when you finish. Leave no temporary files there.")
        if c.folder.get("left_out"):
            lines.append(f"    Not copied, as it can't be read: {k.shorten(', '.join(c.folder['left_out']), 300)}")
    if at_work(card):
        lines.append("Leave out `kanban edit --branch`: it is written already. If you need another folder of the user's, ask for it: only a new start copies it.")
        lines.append("The user sees your changes with Show changes on the card, not in their own folders. Say so when you say where to look.")
    elif k.quick_pending(card):
        lines.append("Change nothing: these copies are thrown away. Only the user chooses the project and the folders, so leave out `--project`.")
        lines.append("If the work needs another folder, it isn't simple.")
    else:
        lines.append("You plan it, so change nothing: these copies are thrown away. If the work needs other folders, put them on the card:")
        lines.append("  kanban edit --folder DIR      copied, too, from the next start on; --no-folder DIR takes it off")
    if card.get("redo"):
        lines += ["", "The user accepted this card, but the work can't be brought back as it is:", card["redo"],
                  "Solve that, check the work again, commit it in a git folder, and finish as before. The card then goes back to Review."]
    return "\n".join(lines)


# --- Review and Accept ---------------------------------------------------------------------------


def changes(space, card_id, full=False):
    """What the card's session changed, for the board: [{ path, copy, changes: { path: what } }], and `diff` with every line."""
    room = room_of(space, card_id)
    if not room or not room.meta["folders"] or room.meta["applied"]:
        raise k.Refused("no-copies", f"card #{card_id} has no copies")
    folders = room.folders()
    with room.still(), room.boxed(folders):
        return [{"path": c.path, "copy": c.at, "changes": c.changes(), **({"diff": c.diff()} if full else {})} for c in folders]


def changes_text(found):
    lines = []
    for c in found:
        lines.append(f"{c['path']}\n  copy: {c['copy']}")
        lines += [f"  {what:8} {name}" for name, what in sorted(c["changes"].items())] or ["  nothing changed"]
        if c.get("diff") and c["changes"]:
            lines += ["", c["diff"]]
    return "\n".join(lines)


def accept(store, space, card_id, by):
    """Accept of a secure card: brings the work back, all of it or nothing.

    Whatever needs the user is refused, and the card stays in Review. What the session has to solve puts the card
    back in Executing with `redo`: work that isn't committed, or originals that changed in the same places.
    """
    card = k.find(store.load(space), card_id)
    room = Room(space, card_id)
    if not room.meta["applied"]:
        sent_back = bring_back(store, space, card, room, by)
        if sent_back:
            return sent_back
    with store.edit(space) as board:
        card = k.find(board, card_id)
        if card["column"] == "review":
            card["work"] = None
            card["copies"] = None
            k.move_card(board, card, "done", by)
    return card


def bring_back(store, space, card, room, by):
    """accept(), up to the originals. Returns the card when it goes back to its session, else None."""
    card_id, folders = card["id"], room.folders()
    with room.still(), room.boxed(folders):
        left = [why for why in (c.unfinished() for c in folders if c.folder["git"]) if why]
        if left:
            return back_to_work(store, space, card_id, by, ". ".join(left))
        scratch = [room.path("scratch", str(i)) for i in range(len(folders))]
        ready_git, ready_plain, blocked, conflicts = [], [], [], []
        for c, at in zip(folders, scratch):
            if c.folder["git"]:
                if card.get("work") and c is folders[0] and card["work"].get("target"):
                    c.folder["target"] = card["work"]["target"]  # the user can choose another one
                result, why, bad = c.prepare(at)
                if why:
                    blocked.append(why)
                elif result:
                    ready_git.append((c, result, at))
            else:
                found, bad = c.check(c.changes())
                ready_plain.append((c, found))
            if bad:
                conflicts.append(f"{c.path} ({k.shorten(', '.join(bad), 200)})")
        if blocked:
            raise k.Refused("in-the-way", f"{'; '.join(blocked)}. Then accept it again. Nothing was changed")
        if conflicts:
            by_hand = room.refresh(store.load(space), card, lambda text: None)
            why = f"The originals changed in the same places since they were copied: {'; '.join(conflicts)}. The folders are copied again."
            return back_to_work(store, space, card_id, by, f"{why}\nStill to combine by hand:\n{by_hand}" if by_hand else why)
        # Git first: a hook of the project can still refuse a merge. A merge that is made, or files that are written,
        # are recognised by the next Accept, which goes on from here.
        failed = []
        for c, result, at in ready_git:
            why = c.merge(result, at)
            room.save()  # `merged`
            if why:
                failed.append(f"{c.path}: {why}")
                if not c.folder.get("merged"):
                    break
        if all(c.folder.get("merged") for c, _, _ in ready_git):
            for c, found in ready_plain:
                c.bring(found, room.path("undo"))
        if failed:
            raise k.Refused("not-merged", f"{'; '.join(failed)}. Solve that, then accept it again")
        room.meta["applied"] = True
        room.save()
    return None


def back_to_work(store, space, card_id, by, why):
    with store.edit(space) as board:
        card = k.find(board, card_id)
        if card["column"] != "review":
            raise k.Refused("wrong-column", f"card #{card_id} is in {card['column'].capitalize()} by now")
        k.move_card(board, card, "executing", by, queue=False, build=False)
        card["feedback"] = None
        card["redo"] = why
    return card


def finished(space, card_id):
    """Once a card is Done and its sessions are closed: what Accept brought back needs no copies any more."""
    room = room_of(space, card_id)
    if room and room.meta["applied"]:
        room.empty()
