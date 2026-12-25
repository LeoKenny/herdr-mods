"""The Kanban boards of herdr-app as a ColliePWA trick: one Page, redrawn after each tap.

Everything is changed through `kanban board`, here or on a machine added to hc. Text comes in as the answer
to an ask. What takes long (accept, start, plan) runs in a process of its own, which outlives the run.
"""

import glob
import json
import os
import subprocess
import sys
import time
import uuid

HOME = os.path.expanduser("~")
HC = f"{HOME}/.local/bin/hc"
APP = os.environ.get("HERDR_APP_HOME") or f"{HOME}/.config/herdr-app"
COLUMNS = ["ideas", "tasks", "executing", "stuck", "review", "done"]
TONES = {"stuck": "warn", "review": "accent", "done": "ok"}
PAGE = 8
SETUP = {"model": ["", "fable", "opus", "sonnet", "haiku"],
    "effort": ["", "low", "medium", "high", "xhigh", "max"],
    "mode": ["", "manual", "acceptEdits", "auto"]}
KINDS = {"plan": ("Planning", "Plan, on cards in Ideas and Tasks."),
    "work": ("Work", "Moving a card to Executing. By task: the model and effort written on the card."),
    "quick": ("Just do it", "The first session, which looks into the idea. The work itself starts as set for Work, "
    "with the permissions chosen here."),
    "agent": ("Kanban agent", "The chat beside the board, on the computer.")}
NAMES = {"": "Default", "task": "By task", "xhigh": "Extra high", "manual": "Ask", "acceptEdits": "Accept edits"}
# What a GitHub link can be set to: option of the command, key in its answer, name, choices, key of the named people.
LINK = [("import", "rule", "Which issues come in", [("all", "All open issues"), ("assigned", "Assigned to me"), ("label", "With a label")], None),
    ("chat", "chat", "Planning chat in an issue starts", [("button", "By my button"), ("auto", "Automatically")], None),
    ("opens", "opens", "It starts for new issues by", [("me", "Me"), ("users", "Selected people"), ("all", "Everyone")], "openers"),
    ("hears", "hears", "Claude hears comments of", [("me", "Only me"), ("users", "Selected people"), ("all", "Everyone")], "users"),
    ("approve", "approve", "Who can agree to a plan", [("me", "Only me"), ("users", "Selected people")], "approvers"),
    ("runs", "runs", "Just do it, for new issues by", [("no", "Nobody"), ("me", "Me"), ("users", "Selected people"), ("all", "Everyone")], "runners")]

# Text asked for in Asks: kind -> (question, what it does)
TEXTS = {
    "idea": ("What is the new idea?", "The first line is the title, the rest the description."),
    "title": ("What is the new title?", "Replaces the card's title."),
    "desc": ("What is the new description?", "Replaces the whole description."),
    "append": ("What should be added to the description?", "Adds a paragraph at the end."),
    "project": ("Which folder is the work in?", "A full path on the card's machine."),
    "branch": ("Which branch has the work?", "Written on the card for Accept."),
    "target": ("Which branch does it merge into?", "Written on the card for Accept."),
    "step": ("What is the new step?", "Added at the end of the checklist."),
    "editstep": ("How should the step read?", "Replaces its text."),
    "need": ("Which card number does it wait for?", "It starts once that card is Done."),
    "stuck": ("Why is the card stuck?", "Moves it to Stuck with this note."),
    "back": ("What is missing?", "Sends the card back to the top of Tasks."),
    "again": ("What is missing?", "Sends the card back and starts work on it now."),
    "repo": ("Which repo should be linked?", "A project folder, or owner/repo."),
    "label": ("Which label should bring issues in?", "Only open issues with it become cards."),
    "people": ("Which people on GitHub?", "Their GitHub names, with commas between them."),
    "folder": ("Which folder has this repo?", "A full path on the board's machine: Claude reads the code there."),
}


def clip(text, n):
    text = str(text or "")
    return text if len(text) <= n else text[: n - 1] + "…"


# --- the boards

def kanban(machine, args, timeout=8):
    """`kanban board ...` here or on another machine. Returns its JSON; raises with what to read."""
    run = 'unset CLAUDECODE; exec "$HOME/.local/bin/kanban" board --json "$@"'
    command = ["sh", "-c", run, "kanban", *args]
    if machine:
        command = [HC, "exec", "--on", machine, "--timeout", str(timeout), "--", *command]
    r = subprocess.run(command, capture_output=True, text=True, timeout=timeout + 1)
    try:
        answer = json.loads(r.stdout)
    except ValueError:
        raise RuntimeError(clip((r.stderr.strip() or "kanban failed").splitlines()[-1], 300))
    if isinstance(answer, dict) and answer.get("error"):
        raise RuntimeError(answer["error"].get("message"))
    return answer


# Prints the head of every board on a machine; run there as it is.
LIST = """
import glob, json, os
out = []
app = os.environ.get("HERDR_APP_HOME") or os.path.expanduser("~/.config/herdr-app")
for path in sorted(glob.glob(app + "/data/kanban/boards/*.json")):
    try:
        b = json.load(open(path))
        cols = [c["column"] for c in b["cards"]]
        out.append({"id": b["space"]["id"], "name": b["space"].get("name"), "cards": len(cols),
                    "review": cols.count("review"), "stuck": cols.count("stuck")})
    except (OSError, ValueError, KeyError):
        pass
print(json.dumps(out))
"""


def all_boards(state):
    """(machine, board head) of this machine and, kept for a minute, of the others."""
    def read(machine):
        command = [HC, "exec", "--on", machine, "--timeout", "3", "--"] if machine else []
        r = subprocess.run([*command, "python3", "-c", LIST], capture_output=True, text=True, timeout=4)
        return json.loads(r.stdout)

    found = [(None, b) for b in read(None)]
    cache = state.data.get("remote")
    if not cache or time.time() - cache["at"] > (600 if state.tapped else 60):  # a tap doesn't wait for other machines
        boards = []
        try:
            r = subprocess.run([HC, "machine", "ls", "--json"], capture_output=True, text=True, timeout=2)
            names = [m["name"] for m in json.loads(r.stdout)["machines"] if m.get("state") == "connected"]
        except (OSError, ValueError, KeyError, subprocess.TimeoutExpired):
            names = []
        deadline = time.time() + 5
        for name in names:
            if time.time() < deadline:
                try:
                    boards += [[name, b] for b in read(name)]
                except (OSError, ValueError, subprocess.TimeoutExpired):
                    pass
        cache = state.data["remote"] = {"at": time.time(), "boards": boards}
    return found + [tuple(x) for x in cache["boards"]]


def settings():
    try:
        with open(f"{APP}/shared.json") as f:
            return json.load(f).get("kanban.setup") or {}
    except (OSError, ValueError):
        return {}


def setup_of(kind):
    """As setupFrom() in the mod's board.js."""
    saved = settings()
    setup = saved.get(kind)
    if kind == "quick" and not setup:
        return {"model": "sonnet", "effort": "medium", "mode": "auto"}
    if kind == "work" and not saved.get("byTask"):
        setup = {**(setup or {}), "model": "task", "effort": "task"}
    return {k: (setup or {}).get(k, "") for k in SETUP}


# --- state, and what runs beside a run

class State:
    def __init__(self, folder):
        self.folder, self.path, self.tapped = folder, f"{folder}/state.json", False
        try:
            with open(self.path) as f:
                self.data = json.load(f)
        except (OSError, ValueError):
            self.data = {}

    def save(self):
        os.makedirs(self.folder, exist_ok=True)
        tmp = f"{self.path}.{os.getpid()}"
        with open(tmp, "w") as f:
            json.dump(self.data, f)
        os.replace(tmp, self.path)

    def say(self, text, tone="muted"):
        self.data["message"] = {"text": clip(text, 600), "tone": tone, "at": time.time()}


def background(state, label, job):
    os.makedirs(f"{state.folder}/jobs", exist_ok=True)
    path = f"{state.folder}/jobs/{uuid.uuid4().hex}.json"
    with open(path, "w") as f:
        json.dump({**job, "label": label, "at": time.time()}, f)
    subprocess.Popen([sys.executable, os.path.abspath(__file__), "--job", path], start_new_session=True,
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def run_job(path):
    with open(path) as f:
        job = json.load(f)
    machine, space = job["machine"], job["space"]
    try:
        if job["do"] == "setup":
            text = ask_herdr_to_save(space, job["kind"], job["setup"])
        else:
            answer = kanban(machine, [f"--space={space}", *job["args"]], 600)
            text = answer.get("text") if isinstance(answer, dict) else None
            # Accepted, but a session has to merge: as the board does it.
            if job["args"][0] == "accept" and answer.get("column") == "executing":
                try:
                    text = kanban(machine, [f"--space={space}", "start", job["args"][1]], 600).get("text")
                except RuntimeError as e:
                    raise RuntimeError(f"Accepted, but no session was started to merge it. {e}")
        job.update(ok=True, text=text or "Done.")
    except Exception as e:  # everything ends up on the Page
        job.update(ok=False, text=str(e))
    with open(path, "w") as f:
        json.dump({**job, "ended": time.time()}, f)
    # trick.toml watches this file, so the Page shows the end at once.
    with open(f"{os.path.dirname(os.path.dirname(path))}/ended", "w") as f:
        f.write(job["label"])


def ask_herdr_to_save(space, kind, setup):
    """Leaves a request for the kanban mod, the same way `kanban` does for the Kanban agent."""
    folder, name = f"{APP}/data/kanban/requests", uuid.uuid4().hex
    os.makedirs(folder, exist_ok=True)
    new, done = f"{folder}/{name}.new", f"{folder}/{name}.done"
    with open(f"{new}.tmp", "w") as f:
        json.dump({"id": name, "space": space, "card": 0, "action": "setup",
            "options": {"kind": kind, "setup": setup}}, f)
    os.replace(f"{new}.tmp", new)
    for _ in range(300):
        if os.path.exists(done):
            with open(done) as f:
                answer = json.load(f)
            os.unlink(done)
            if answer.get("error"):
                raise RuntimeError(answer["error"].get("message"))
            return answer.get("text")
        time.sleep(0.1)
    if os.path.exists(new):
        os.unlink(new)
    raise RuntimeError("herdr-app didn't answer, so the setting isn't saved. Is it open, with an updated kanban mod?")


def jobs(state):
    out = []
    for path in glob.glob(f"{state.folder}/jobs/*.json"):
        try:
            with open(path) as f:
                job = json.load(f)
        except (OSError, ValueError):
            continue
        if time.time() - job.get("ended", job["at"]) > 600:
            os.unlink(path)
        else:
            out.append({**job, "id": os.path.basename(path)[:-5]})
    return sorted(out, key=lambda j: -j["at"])


# --- taps

def ask_text(state, kind, **extra):
    state.data["pending"] = {"key": f"t-{uuid.uuid4().hex[:12]}", "kind": kind, **extra,
        "view": dict(state.data.get("view") or {})}


def text_now(view, kind):
    if kind not in ("title", "desc", "project", "branch", "target"):
        return None
    card = next((c for c in kanban(view.get("m"), [f"--space={view['s']}", "ls"])["cards"] if c["id"] == view["c"]), {})
    return {"title": card.get("title"), "desc": card.get("description"), "project": card.get("project")}.get(
        kind, (card.get("work") or {}).get(kind))


def tap(state, intent, value):
    """One control of the Page. `value` is JSON: what the button was drawn for."""
    v = json.loads(value) if value else {}
    view = state.data.setdefault("view", {})
    state.data.pop("message", None)
    if intent == "go":
        state.data["view"] = v
        return
    if intent == "fold":
        state.data.setdefault("folds", {}).setdefault(view["s"], {})[v["col"]] = v["open"]
        return
    if intent == "cancel":
        state.data.pop("pending", None)
        return
    if intent == "seen":
        path = next((p for p in glob.glob(f"{state.folder}/jobs/*.json") if os.path.basename(p) == f"{v['id']}.json"), None)
        return os.unlink(path) if path else None
    if intent == "text":
        kind = v.pop("kind")
        return ask_text(state, kind, now=text_now(view, kind), **v)
    machine, space, card = view.get("m"), view.get("s"), str(view.get("c"))
    here = {"machine": machine, "space": space}
    view.pop("sure", None)
    if intent == "slow":
        background(state, v["label"], {**here, "do": "kanban", "args": v["args"]})
    elif intent == "setup":
        local = v.pop("space")
        background(state, f"{KINDS[v['kind']][0]} sessions", {"do": "setup", "machine": None, "space": local, **v})
    elif intent == "do":
        kanban(machine, [f"--space={space}", *v["args"]])
        if v["args"][0] == "rm":
            view.pop("c", None)
            view.pop("conf", None)
    else:
        state.say(f"Unknown tap {intent} on card {card}", "warn")


def answer(state, pending, text):
    kind, view = pending["kind"], pending["view"]
    machine, space, card, n = view.get("m"), view.get("s"), str(view.get("c")), str(pending.get("n"))
    title, _, rest = text.strip().partition("\n")
    args = {
        "idea": ["add", "--column=ideas", *([f"--desc={rest.strip()}"] if rest.strip() else []), "--", title],
        "title": ["edit", card, f"--title={title}"],
        "desc": ["edit", card, f"--desc={text}"],
        "append": ["edit", card, f"--append={text}"],
        "project": ["edit", card, f"--project={title}"],
        "branch": ["edit", card, f"--branch={title}"],
        "target": ["edit", card, f"--target={title}"],
        "step": ["step", card, "add", "--", title],
        "editstep": ["step", card, "edit", n, "--", title],
        "need": ["needs", card, "add", title.lstrip("#")],
        "stuck": ["move", card, "stuck", f"--note={text}"],
        "back": ["move", card, "tasks", "--top", f"--note={text}"],
        "again": ["start", card, f"--note={text}"],
        "repo": ["github", "add", "--", title],
        "label": ["github", "set", f"--import=label:{title}", "--", pending.get("repo", "")],
        "people": ["github", "set", f"--{pending.get('flag')}=users:{title.replace('@', '').replace(' ', '')}", "--", pending.get("repo", "")],
        "folder": ["github", "set", f"--project={title}", "--", pending.get("repo", "")],
    }[kind]
    if kind in ("again", "repo"):
        background(state, TEXTS[kind][0], {"do": "kanban", "machine": machine, "space": space, "args": args})
    else:
        kanban(machine, [f"--space={space}", *args])
        state.say("Saved.", "ok")


# --- the Page

def node(kind, text=None, kids=None, **attrs):
    out = {"kind": kind}
    if text is not None:
        out["text"] = " ".join(text.split())
    attrs = {k: v for k, v in attrs.items() if v is not None}
    if attrs:
        out["attrs"] = attrs
    if kids is not None:
        out["kids"] = kids
    return out


def button(label, intent, value=None, **attrs):
    return node("button", label=label, intent=intent,
        value=None if value is None else json.dumps(value, separators=(",", ":")), **attrs)


def bars(buttons, n=2):
    return [node("bar", kids=buttons[i:i + n]) for i in range(0, len(buttons), n)]


def act(label, *args, slow=False, **attrs):
    if slow:
        return button(label, "slow", {"label": f"{label} #{args[1]}" if len(args) > 1 else label, "args": list(args)}, **attrs)
    return button(label, "do", {"args": list(args)}, **attrs)


def words(label, kind, _tone=None, _icon=None, **extra):
    return button(label, "text", {"kind": kind, **extra}, tone=_tone, icon=_icon)


def group(label, kids, fold="open"):
    return node("group", label=clip(label, 60), fold=fold, kids=kids[:24])


def heading(text):
    return node("para", clip(text, 300), role="heading")


def quiet(text):
    return node("para", kids=[node("run", clip(text, 1900), style="dim")])


def named(value):
    return NAMES.get(value) or value.capitalize()


def picked(on):
    """Collie draws a pressed button like any other, so the choice gets a check mark."""
    return {"pressed": "true", "icon": "check", "tone": "accent"} if on else {"pressed": "false"}


def choice(name, options, n=3):
    return [node("para", kids=[node("run", name, style="bold")]), *bars(options, n)]


def nav(*buttons):
    return node("bar", kids=list(buttons))


def session_of(card, facts, machine):
    terminal = (card.get("session") or {}).get("terminal")
    for s in facts.get("sessions", []):
        here = s.get("memberId") == facts.get("memberId") if not machine else s.get("host") == machine
        if terminal and here and s.get("paneId") == terminal.split("/")[-1]:
            return s
    return None


def boards_view(state):
    rows = []
    for machine, b in all_boards(state):
        waits = [f"{b[k]} {name}" for k, name in (("review", "to review"), ("stuck", "stuck")) if b[k]]
        rows.append(node("row", clip(b["name"] or b["id"], 100), tone="warn" if b["stuck"] else "accent" if b["review"] else None,
            kids=[node("para", " · ".join([*([f"on {machine}"] if machine else []), f"{b['cards']} card{'s' * (b['cards'] != 1)}", *waits])),
            button("Open", "go", {"m": machine, "s": b["id"]})]))
    if not rows:
        return [node("para", "No board yet. Open the Kanban board in herdr-app once.")]
    return [heading("Boards"), node("list", kids=rows[:24])]


def card_end(card, session):
    steps = card.get("checklist") or []
    if session:
        return session["status"]
    if card.get("queued"):
        return "waits"
    return f"{sum(x['done'] for x in steps)}/{len(steps)}" if steps and card["column"] != "done" else None


def card_rows(cards, at, facts):
    return [node("row", clip(f"#{c['id']} {c['title']}", 120), tone=TONES.get(c["column"]), end=card_end(c, session_of(c, facts, at["m"])),
        kids=[button("Open", "go", {**at, "c": c["id"]})]) for c in cards]


def board_view(state, view, board, facts, most=PAGE):
    """The columns as lists that fold, in the board's order. `most`: the cards shown of each; the rest is on a screen of its own.
    Collie's own groups forget what was folded when another screen is drawn, so the folds are kept in the state."""
    at = {"m": view.get("m"), "s": view["s"]}
    folds = state.data.get("folds", {}).get(view["s"], {})
    out = [nav(button("Boards", "go", {}, icon="back"), words("New idea", "idea", "accent", "plus"),
        button("Settings", "go", {**at, "set": True}, icon="settings"))]
    for column in COLUMNS:
        cards = in_column(board, column)
        shown = folds.get(column, bool(cards) and column != "done")
        out.append(nav(button(f"{column.title()} {len(cards)}", "fold", {"col": column, "open": not shown},
            icon="down" if shown else "next", tone=TONES.get(column) if cards else "muted")))
        if shown:
            rows = card_rows(cards[:most], at, facts)
            if len(cards) > most:
                rows.append(node("row", f"{len(cards) - most} more", kids=[button("Show all", "go", {**at, "col": column})]))
            out.append(node("list", kids=rows) if rows else quiet("No cards."))
    # a part holds 16 KiB
    return out if most == 1 or len(json.dumps(out)) < 14500 else board_view(state, view, board, facts, most - 1)


def in_column(board, column):
    cards = [c for c in board["cards"] if c["column"] == column]
    return cards[::-1] if column == "done" else cards  # what was done last comes first


def column_view(view, board, facts):
    column, cards = view["col"], in_column(board, view["col"])
    page = min(view.get("p", 0), max(len(cards) - 1, 0) // PAGE)
    at = {"m": view.get("m"), "s": view["s"], "col": column}
    out = [nav(button("Board", "go", {"m": at["m"], "s": at["s"]}, icon="back")), heading(f"{column.title()} ({len(cards)})")]
    rows = card_rows(cards[page * PAGE:(page + 1) * PAGE], {**at, "p": page}, facts)
    out.append(node("list", kids=rows) if rows else quiet("No cards."))
    turn = [button("Previous", "go", {**at, "p": page - 1})] if page else []
    if (page + 1) * PAGE < len(cards):
        turn.append(button(f"More ({len(cards) - (page + 1) * PAGE})", "go", {**at, "p": page + 1}))
    return out + bars(turn)


def sure_part(view, card):
    """The question before Accept."""
    work, how = card.get("work") or {}, view["sure"]
    merges = how == "yes" and work.get("branch")
    return [node("para", f"Merge {work['branch']} into {work.get('target') or 'its target'}, push it and move the card to Done?" if merges
        else "Move the card to Done, without merging anything?"),
        nav(button("Yes, accept it", "slow", {"label": f"Accept #{card['id']}",
            "args": ["accept", str(card["id"]), *(["--just"] if how == "just" else [])]}, tone="ok", icon="check"),
            button("No", "go", {k: v for k, v in view.items() if k != "sure"}))]


def moves(card, view):
    i, column = str(card["id"]), card["column"]
    move = lambda label, to, *more, **a: act(label, "move", i, to, *more, **a)
    if column == "ideas":
        return [[act("Plan with Claude", "plan", i, slow=True, tone="accent"),
            act("Just do it", "just-do", i, slow=True, confirm="Tap again to start")],
            [move("To Tasks", "tasks"), move("To the top", column, "--top")], [move("To Done", "done", confirm="Tap again: Done")]]
    if column == "tasks":
        return [[act("Start the work", "start", i, slow=True, tone="accent", icon="play", confirm="Tap again to start"),
            act("Plan with Claude", "plan", i, slow=True)],
            [move("I do it myself", "executing", "--no-start"), move("To the top", column, "--top")], [move("Back to Ideas", "ideas"), move("To Done", "done", confirm="Tap again: Done")]]
    if column in ("executing", "stuck"):
        first = [act("Start without waiting", "now", i, slow=True, tone="accent", confirm="Tap again to start")] if card.get("queued") else \
            [act("Resume its session", "resume", i, slow=True, tone="accent")]
        return [first, [words("Mark as stuck", "stuck") if column == "executing" else move("Not stuck", "executing", "--no-start"),
            move("Back to Tasks", "tasks")], [move("To Done, no merge", "done", confirm="Tap again: Done")]]
    if column == "review":  # no `confirm`: its second tap counts for 4 seconds only, and says nothing after that
        unsure = card.get("project") and not (card.get("work") or {}).get("branch")  # no branch to merge
        rows = [[button("Accept, move to Done", "go", {**view, "sure": "just" if unsure else "yes"}, tone="ok", icon="check")]]
        if unsure:
            rows.append([act("Let Claude check first", "accept", i, "--check", slow=True)])
        return rows + [[words("Send back", "back", "warn"), words("Send back and start", "again", "warn")]]
    return [[move("Back to Tasks", "tasks")]]


def card_view(view, card, facts, busy=False):
    """`busy`: something was just started for it. Collie remembers what is folded by its place, so the groups keep theirs."""
    i, column = str(card["id"]), card["column"]
    at = {k: view[k] for k in ("m", "s", "col", "p") if k in view}
    s, chosen = session_of(card, facts, view.get("m")), card.get("choice") or {}
    bar = nav(button(at["col"].title() if "col" in at else "Board", "go", at, icon="back"), button("Card settings", "go", {**view, "conf": True}, icon="settings"))
    folder = os.path.basename((card.get("project") or "").rstrip("/"))
    model = " · ".join(named(chosen[k]) for k in ("model", "effort") if chosen.get(k))
    top = [heading(f"#{i} {card['title']}"),
        node("bar", kids=[node("chip", column.title(), tone=TONES.get(column, "accent")), *(node("chip", clip(x, 40)) for x in (
        folder, model, "Waits to start" if card.get("queued") else "", "Secure" if card.get("secure") else "") if x)])]
    if s:
        top.append(nav(node("link", f"Open its session ({s['status']})", href=s["id"])))
    asks = view.get("sure") and column == "review" and not busy
    top += sure_part(view, card) if asks else []
    for row in [] if asks else moves(card, view):
        for b in row if busy else []:
            b["attrs"]["disabled"] = "Wait until it is done"
        top.append(nav(*row))
    for label, key in (("Why it is stuck", "stuck"), ("Result", "result"), ("You sent it back", "feedback"),
        ("Accepted, not merged yet", "merging")):
        if card.get(key) and len(top) < 17:  # a block holds 24
            top += [node("para", kids=[node("run", label, style="bold")]), *paragraphs(card[key], 7)]

    steps, needs = card.get("checklist") or [], card.get("needs") or []
    rows = [node("row", clip(x["text"], 90), icon="check" if x["done"] else "minus", tone="ok" if x["done"] else None,
        kids=[act("Undo" if x["done"] else "Done", "step", i, "undo" if x["done"] else "done", str(n))])
        for n, x in enumerate(steps[:20], 1)]
    out = [bar, node("card", tone=TONES.get(column), kids=top),
        group(f"Steps: {sum(x['done'] for x in steps)} of {len(steps)} done" if steps else "Steps",
        rows + [nav(words("Add a step", "step", None, "plus"),
        *([button("Change steps", "go", {**view, "steps": True}, icon="edit")] if steps else []))]),
        group(f"Waits for {len(needs)} card{'s' * (len(needs) != 1)}" if needs else "Waits for no card",
        [node("row", clip(f"#{x['id']} {x.get('title') or ''}", 90), kids=[act("Remove", "needs", i, "rm", str(x["id"]))])
        for x in needs] + [nav(words("Add a card to wait for", "need", None, "plus"))], "closed")]
    description = card.get("description") or ""
    room = 14500 - len(json.dumps(out))  # a part holds 16 KiB
    shown = description[:max(0, min(room, 7600))]
    while len(json.dumps(shown)) > max(room, 2):
        shown = shown[: len(shown) * 3 // 4]
    more = [] if shown == description else [quiet("… (cut; see the board for the rest)")]
    out.insert(2, group("Description", paragraphs(shown) + more or [quiet("Nothing written yet.")]))
    return out


def paragraphs(text, most=22):
    """A text of several lines as nodes: Collie leaves out one that holds a line break."""
    parts = [line[x:x + 1900] for line in str(text).replace("**", "").split("\n") if line.strip() for x in range(0, len(line), 1900)]
    if len(parts) > most:
        parts[most - 1:] = [clip(" ".join(parts[most - 1:]), 2000)]
    return [node("para", p.strip()[2:], bullet="•") if p.strip()[:2] in ("- ", "* ") and p.strip()[2:].strip()
        else node("para", p.strip().lstrip("#").strip() or "-") for p in parts]


def card_settings_view(view, card):
    i, chosen = str(card["id"]), card.get("choice") or {}
    back = {k: v for k, v in view.items() if k != "conf"}
    out = [nav(button("Card", "go", back, icon="back")), heading(f"Settings of #{i} {card['title']}")]
    for key, name in (("model", "Model for the work"), ("effort", "Effort")):
        out += choice(name, [act(named(v), "edit", i, f"--{key}={v}", **picked(chosen.get(key, "") == v)) for v in SETUP[key]])
    for key, name, on, off in (("full", "Built-in skills, connectors and Chrome", "--full", "--lean"),
        ("secure", "Runs in Docker, on copies (secure)", "--secure", "--no-secure")):
        out += choice(name, [act("Off", "edit", i, off, **picked(not card.get(key))), act("On", "edit", i, on, **picked(card.get(key)))])
    work = card.get("work") or {}
    rows = [node("row", name, kids=[node("para", clip(now or "Not set", 300)), words("Change", kind)]) for name, kind, now in (
        ("Title", "title", card["title"]), ("Description", "desc", clip(card.get("description"), 80)),
        ("Project folder", "project", card.get("project")), ("Branch", "branch", work.get("branch")),
        ("Merges into", "target", work.get("target")))]
    out.append(node("list", kids=rows))
    return out + [nav(words("Add to the description", "append", None, "plus")),
        nav(act("Delete card", "rm", i, tone="danger", icon="delete", confirm="Tap again to delete"))]


def steps_view(view, card):
    i = str(card["id"])
    back = {k: v for k, v in view.items() if k not in ("steps", "sp")}
    out = [nav(button("Card", "go", back, icon="back"))]
    steps, page = card.get("checklist") or [], view.get("sp", 0)
    for n, x in list(enumerate(steps, 1))[page * 8:(page + 1) * 8]:
        out.append(node("card", kids=[node("para", clip(f"{n}. {x['text']}", 300)),
            node("bar", kids=[words("Reword", "editstep", n=n),
            act("Remove", "step", i, "rm", str(n), confirm="Tap again to remove")])]))
    turn = [button("Previous", "go", {**view, "sp": page - 1})] if page else []
    if (page + 1) * 8 < len(steps):
        turn.append(button("More", "go", {**view, "sp": page + 1}))
    return out + (bars(turn) if turn else [])


def sessions_view(state, view, back):
    # Herdr takes the request for a space it has open: this one, when it is of this computer.
    kind = view["kind"]
    local = view["s"] if not view.get("m") else next((b["id"] for m, b in all_boards(state) if not m), None)
    out = [nav(button("Settings", "go", back, icon="back")), heading(f"{KINDS[kind][0]} sessions"), quiet(KINDS[kind][1])]
    now = setup_of(kind)
    for job in jobs(state):  # what was tapped a moment ago shows at once, while herdr-app saves it
        if job["do"] == "setup" and job["kind"] == kind and "ended" not in job:
            now = {**now, **job["setup"]}
            break
    for key, values in SETUP.items():
        if kind == "work" and key != "mode":
            values = ["task", *values]
        out += choice({"model": "Model", "effort": "Effort", "mode": "Permissions"}[key], [
            button(named(v), "setup", {"space": local, "kind": kind, "setup": {**now, key: v}},
            disabled=None if local else "No board on this machine", **picked(now[key] == v)) for v in values])
    return out + [quiet("For sessions that start or resume from now on. Default is what your Claude settings say.")]


def people(link, key, who):
    """As peopleOf() in the mod's board.js: a list with nobody on it is only the user."""
    rule, names = link.get(key), (link.get(who) or []) if who else []
    return ("me" if rule == "users" and not names else rule), names


def link_now(link, setting):
    flag, key, _, options, who = setting
    rule, names = people(link, key, who)
    if rule == "users":
        return ", ".join(f"@{n}" for n in names)
    return f"Label: {link.get('label')}" if rule == "label" else dict(options).get(rule, str(rule))


def link_view(view, back, link):
    repo = link["repo"]
    out = [nav(button("Settings", "go", back, icon="back")), heading(repo),
        quiet(" · ".join(["private" if link.get("private") else "public", link.get("folder") or "no folder"]))]
    if link.get("error"):
        out.append(node("card", tone="danger", kids=[node("para", clip(link["error"], 600))]))
    for setting in LINK:
        flag, key, name, options, who = setting
        if flag == "opens" and link.get("chat") != "auto":
            continue
        rule, _ = people(link, key, who)
        buttons = []
        for value, label in options:
            on = picked(rule == value)
            if value == "label":
                buttons.append(button(clip(link_now(link, setting), 24) if rule == value else label, "text", {"kind": "label", "repo": repo}, **on))
            elif value == "users":
                buttons.append(button(clip(link_now(link, setting), 24) if rule == value else label, "text",
                    {"kind": "people", "flag": flag, "repo": repo}, **on))
            else:
                buttons.append(act(label, "github", "set", f"--{flag}={value}", "--", repo, **on))
        out += [*choice(name, buttons[:2] if len(buttons) > 3 else buttons, 2), *(bars(buttons[2:]) if len(buttons) > 3 else [])]
    runs, hears, opens = (people(link, k, w)[0] for k, w in (("runs", "runners"), ("hears", "users"), ("opens", "openers")))
    if not link.get("private") and "all" in (runs, hears, opens if link.get("chat") == "auto" else ""):
        out.append(node("card", tone="warn", kids=[node("para", "This repo is public: anyone on GitHub can have Claude work on what they "
            "write, which uses up your limits.")]))
    return out + [nav(words("Change its folder" if link.get("folder") else "Choose its folder", "folder", None, "folder", repo=repo)),
        nav(act("Unlink this repo", "github", "rm", "--", repo, tone="danger", icon="delete", confirm="Tap again to unlink"))]


def settings_view(state, view):
    at = {k: view[k] for k in ("m", "s") if k in view}
    here = {**at, "set": True}
    if view.get("kind"):
        return sessions_view(state, view, here)
    links = kanban(view.get("m"), [f"--space={view['s']}", "github", "ls"]).get("links", [])
    if view.get("repo"):
        link = next((x for x in links if x["repo"] == view["repo"]), None)
        if link:
            return link_view(view, here, link)
    out = [nav(button("Board", "go", at, icon="back")), heading("Claude sessions"),
        quiet("Model · effort · permissions, for every board of this computer.")]
    rows = []
    for kind, (name, _) in KINDS.items():
        now = setup_of(kind)
        rows.append(node("row", name, kids=[node("para", " · ".join(named(now[k]) for k in SETUP)), button("Change", "go", {**here, "kind": kind})]))
    out += [node("list", kids=rows), heading("GitHub issues")]
    if links:
        out.append(node("list", kids=[node("row", clip(x["repo"], 100), tone="danger" if x.get("error") else None, kids=[
            node("para", f"{link_now(x, LINK[0])}. Just do it: {link_now(x, LINK[5]).lower()}"),
            button("Change", "go", {**here, "repo": x["repo"]})]) for x in links[:24]]))
    else:
        out.append(quiet("No repo is linked. Open issues of a linked repo come in as cards in Ideas."))
    return out + [nav(words("Link a repo", "repo", None, "plus"),
        *([act("Check issues now", "github", "check", slow=True, icon="refresh")] if links else []))]


def notices(state):
    out, pending, message = [], state.data.get("pending"), state.data.get("message")
    if pending:
        out.append(("accent", [
            node("para", f"{TEXTS[pending['kind']][0]} Tap Asks at the bottom to type it (it takes a few seconds to appear), then Kanban to come back."),
            nav(button("Cancel", "cancel"))]))
    if message and time.time() - message["at"] < 60:
        out.append((message["tone"], [node("para", message["text"])]))
    for job in jobs(state):
        done, age = "ended" in job, time.time() - job.get("ended", job["at"])
        if len(out) > 3 or (done and job["ok"] and age > 60) or (job["do"] == "setup" and (job["ok"] if done else age < 5)):
            continue  # a saved setting shows by its check mark
        kids = [node("para", clip(f"{job['label']}: {job['text'] if done else 'working…'}", 600))]
        if done:
            kids.append(nav(button("OK", "seen", {"id": job["id"]})))
        out.append((("ok" if job["ok"] else "danger") if done else "accent", kids))
    return out


def page(state, facts):
    view = screen(state, facts)
    said = notices(state)
    if said:
        # In one block with the first node, so that nothing moves down.
        tone = next((t for t in ("danger", "warn", "accent") if any(t == x for x, _ in said)), said[0][0])
        kids = [k for _, nodes in said for k in nodes]
        view[0] = node("card", tone=tone, kids=[*kids, view[0]] if view[0]["kind"] in ("bar", "para") else kids)
    return view


def screen(state, facts):
    view = state.data.get("view") or {}
    if not view.get("s"):
        return boards_view(state)
    board = kanban(view.get("m"), [f"--space={view['s']}", "ls"])
    if view.get("set"):
        return settings_view(state, view)
    card = next((c for c in board["cards"] if c["id"] == view.get("c")), None)
    if not card:
        return column_view(view, board, facts) if view.get("col") else board_view(state, view, board, facts)
    if view.get("steps"):
        return steps_view(view, card)
    if view.get("conf"):
        return card_settings_view(view, card)
    busy = any("ended" not in j and j["do"] == "kanban" and (j["machine"], j["space"]) == (view.get("m"), view["s"])
        and j["args"][1:2] == [str(card["id"])] for j in jobs(state))
    return card_view(view, card, facts, busy)


def main():
    facts = json.load(sys.stdin)
    state = State(facts["trick"]["state"])
    trigger = facts.get("trigger") or {}
    state.tapped = trigger.get("kind") == "tap"
    try:
        if state.tapped:
            pending = state.data.get("pending")
            if (trigger.get("node") or "").startswith("asks/"):
                if pending and trigger["node"] == f"asks/{pending['key']}":
                    state.data.pop("pending")
                    text = (trigger.get("value") or {}).get("text")
                    if trigger.get("intent") != "dismiss" and text:
                        state.data["view"] = pending["view"]
                        answer(state, pending, text)
                else:
                    state.say("That question was replaced by a newer one, so its answer changed nothing.", "warn")
            else:
                tap(state, trigger.get("intent"), trigger.get("value"))
    except Exception as e:
        state.say(str(e), "danger")
    try:
        view = page(state, facts)
    except Exception as e:  # a board that is gone, a machine that is off
        view = [node("card", tone="danger", kids=[node("para", clip(e, 600))]), *bars([button("All boards", "go", {})])]
    heads = [b for _, b in all_boards(state)]
    waiting = sum(b["review"] + b["stuck"] for b in heads)
    asks = []
    pending = state.data.get("pending")
    if pending:
        title, summary = TEXTS[pending["kind"]]
        now = pending.get("now") or ""
        if now and len(now) <= 180 and "\n" not in now:
            summary = f"{summary} Now: {now}"
        asks = [{"key": pending["key"], "title": title, "summary": summary, "text": "required",
            **({"body": clip(f"Now:\n{now}", 4000)} if now and "Now:" not in summary else {})}]
    state.save()
    print(json.dumps({"v": 1, "asks": asks, "parts": [
        {"at": "session", "id": "main", "name": "Kanban", "icon": "flag", "badge": {"count": waiting},
        "subtitle": f"{waiting} waiting for you", "view": view[:24]},
        {"at": "tabbar", "id": "tab", "item": {"label": "Kanban", "icon": "flag", "badge": waiting}},
        {"at": "dashboard", "id": "kanban", "item": {"label": "Kanban", "icon": "flag", "badge": waiting}},
    ]}))


if __name__ == "__main__":
    if sys.argv[1:2] == ["--job"]:
        run_job(sys.argv[2])
    else:
        main()
