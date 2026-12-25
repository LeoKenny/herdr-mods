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
APP = os.environ.get("HERDR_APP_HOME") or f"{HOME}/.config/herdr-app"
COLUMNS = ["ideas", "tasks", "executing", "stuck", "review", "done"]
TONES = {"stuck": "warn", "review": "accent", "done": "ok"}
PAGE = 8
SETUP = {"model": ["", "fable", "opus", "sonnet", "haiku"],
         "effort": ["", "low", "medium", "high", "xhigh", "max"],
         "mode": ["", "manual", "acceptEdits", "auto"]}
KINDS = {"plan": "Planning", "work": "Work", "quick": "Just do it", "agent": "Kanban agent"}
# A GitHub link: setting of the command, key in its answer, name, what a tap cycles through.
LINK = [("chat", "chat", "Chat starts", ["button", "auto"]),
        ("opens", "opens", "Auto chat for", ["me", "all"]),
        ("hears", "hears", "Claude hears", ["me", "all"]),
        ("runs", "runs", "Just do it", ["no", "me", "all"]),
        ("import", "rule", "Comes in", ["all", "assigned"])]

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
}


def clip(text, n):
    text = str(text or "")
    return text if len(text) <= n else text[: n - 1] + "…"


# --- the boards -------------------------------------------------------------------------------------

def kanban(machine, args, timeout=8):
    """`kanban board ...` here or on another machine. Returns its JSON; raises with what to read."""
    run = 'unset CLAUDECODE; exec "$HOME/.local/bin/kanban" board --json "$@"'
    command = ["sh", "-c", run, "kanban", *args]
    if machine:
        command = [f"{HOME}/.local/bin/hc", "exec", "--on", machine, "--timeout", str(timeout), "--", *command]
    r = subprocess.run(command, capture_output=True, text=True, timeout=timeout + 1)
    try:
        answer = json.loads(r.stdout)
    except ValueError:
        raise RuntimeError(clip((r.stderr.strip() or "kanban failed").splitlines()[-1], 300))
    if isinstance(answer, dict) and answer.get("error"):
        error = RuntimeError(answer["error"].get("message"))
        error.code = answer["error"].get("code")
        raise error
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
        command = ["python3", "-c", LIST]
        if machine:
            command = [f"{HOME}/.local/bin/hc", "exec", "--on", machine, "--timeout", "3", "--", *command]
        r = subprocess.run(command, capture_output=True, text=True, timeout=4)
        return json.loads(r.stdout)

    found = [(None, b) for b in read(None)]
    cache = state.data.get("remote")
    if not cache or time.time() - cache["at"] > 60:
        boards = []
        try:
            r = subprocess.run([f"{HOME}/.local/bin/hc", "machine", "ls", "--json"], capture_output=True, text=True, timeout=2)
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
        with open(f"{APP}/shared.json", encoding="utf-8") as f:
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


# --- state, and what runs beside a run --------------------------------------------------------------

class State:
    def __init__(self, folder):
        self.folder, self.path = folder, f"{folder}/state.json"
        try:
            with open(self.path, encoding="utf-8") as f:
                self.data = json.load(f)
        except (OSError, ValueError):
            self.data = {}

    def save(self):
        os.makedirs(self.folder, exist_ok=True)
        tmp = f"{self.path}.{os.getpid()}"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.data, f)
        os.replace(tmp, self.path)

    def say(self, text, tone="muted"):
        self.data["message"] = {"text": clip(text, 600), "tone": tone, "at": time.time()}


def background(state, label, job):
    """Runs a job in a process of its own; its end shows on the Page."""
    os.makedirs(f"{state.folder}/jobs", exist_ok=True)
    path = f"{state.folder}/jobs/{uuid.uuid4().hex}.json"
    with open(path, "w", encoding="utf-8") as f:
        json.dump({**job, "label": label, "at": time.time()}, f)
    subprocess.Popen([sys.executable, os.path.abspath(__file__), "--job", path], start_new_session=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def run_job(path):
    with open(path, encoding="utf-8") as f:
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
                    why = answer.get("merging") or answer.get("redo")
                    raise RuntimeError(f"Accepted and back in Executing ({why}), but no session was started for it. {e}")
        job.update(ok=True, text=text or "Done.")
    except Exception as e:  # everything ends up on the Page
        job.update(ok=False, text=str(e), code=getattr(e, "code", None))
    with open(path, "w", encoding="utf-8") as f:
        json.dump({**job, "ended": time.time()}, f)


def ask_herdr_to_save(space, kind, setup):
    """Leaves a request for the kanban mod, the same way `kanban` does for the Kanban agent."""
    folder, name = f"{APP}/data/kanban/requests", uuid.uuid4().hex
    os.makedirs(folder, exist_ok=True)
    new, done = f"{folder}/{name}.new", f"{folder}/{name}.done"
    with open(f"{new}.tmp", "w", encoding="utf-8") as f:
        json.dump({"id": name, "space": space, "card": 0, "action": "setup",
                   "options": {"kind": kind, "setup": setup}}, f)
    os.replace(f"{new}.tmp", new)
    for _ in range(300):
        if os.path.exists(done):
            with open(done, encoding="utf-8") as f:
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
    """The jobs of the last ten minutes, newest first."""
    out = []
    for path in glob.glob(f"{state.folder}/jobs/*.json"):
        try:
            with open(path, encoding="utf-8") as f:
                job = json.load(f)
        except (OSError, ValueError):
            continue  # being written
        if time.time() - job.get("ended", job["at"]) > 600:
            os.unlink(path)
        else:
            out.append(job)
    return sorted(out, key=lambda j: -j["at"])


# --- taps ---------------------------------------------------------------------------------------------

def ask_text(state, kind, **extra):
    state.data["pending"] = {"key": f"t-{uuid.uuid4().hex[:12]}", "kind": kind, **extra,
                             "view": dict(state.data.get("view") or {})}
    state.say("Type your answer in Asks.", "accent")


def tap(state, intent, value):
    """One control of the Page. `value` is JSON: what the button was drawn for."""
    v = json.loads(value) if value else {}
    view = state.data.setdefault("view", {})
    state.data.pop("message", None)
    if intent == "go":  # another screen
        state.data["view"] = v
        return
    if intent == "cancel":
        state.data.pop("pending", None)
        return
    if intent == "text":
        kind = v.pop("kind")
        return ask_text(state, kind, **v)
    machine, space, card = view.get("m"), view.get("s"), str(view.get("c"))
    here = {"machine": machine, "space": space}
    if intent == "slow":
        background(state, v["label"], {**here, "do": "kanban", "args": v["args"]})
    elif intent == "setup":
        local = v.pop("space")
        background(state, f"{KINDS[v['kind']]} settings", {"do": "setup", "machine": None, "space": local, **v})
    elif intent == "do":
        kanban(machine, [f"--space={space}", *v["args"]])
        if v["args"][0] == "rm":
            view.pop("c", None)
        state.data.pop("remote", None)
    else:
        state.say(f"Unknown tap {intent} on card {card}", "warn")


def answer(state, pending, text):
    """The words for an ask, turned into one command."""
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
    }[kind]
    if kind in ("again", "repo"):
        background(state, TEXTS[kind][0], {"do": "kanban", "machine": machine, "space": space, "args": args})
    else:
        kanban(machine, [f"--space={space}", *args])
        state.say("Saved.", "ok")


# --- the Page -----------------------------------------------------------------------------------------

def node(kind, text=None, kids=None, **attrs):
    out = {"kind": kind}
    if text is not None:
        out["text"] = text
    attrs = {k: v for k, v in attrs.items() if v is not None}
    if attrs:
        out["attrs"] = attrs
    if kids is not None:
        out["kids"] = kids
    return out


def button(label, intent, value=None, **attrs):
    return node("button", label=label, intent=intent,
                value=None if value is None else json.dumps(value, separators=(",", ":")), **attrs)


def bars(buttons, n=4):
    return [node("bar", kids=buttons[i:i + n]) for i in range(0, len(buttons), n)]


def act(label, *args, slow=False, **attrs):
    if slow:
        return button(label, "slow", {"label": f"{label} #{args[1]}" if len(args) > 1 else label, "args": list(args)}, **attrs)
    return button(label, "do", {"args": list(args)}, **attrs)


def words(label, kind, _tone=None, **extra):
    return button(label, "text", {"kind": kind, **extra}, tone=_tone)


def group(label, kids, fold="open"):
    return node("group", label=clip(label, 60), fold=fold, kids=kids[:24])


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
        waits = f"{b['review']} review · {b['stuck']} stuck" if b["review"] or b["stuck"] else f"{b['cards']} cards"
        rows.append(node("row", clip(f"{b['name'] or b['id']}" + (f" ({machine})" if machine else ""), 100), end=waits[:24],
                         tone="warn" if b["stuck"] else "accent" if b["review"] else None,
                         kids=[button("Open", "go", {"m": machine, "s": b["id"]})]))
    if not rows:
        return [node("para", "No board yet. Open the Kanban board in herdr-app once.")]
    return [node("list", kids=rows[:24])]


def board_view(state, view, board, facts):
    at = {"m": view.get("m"), "s": view["s"]}
    column = view.get("col") or next((c for c in ("review", "stuck", "executing", "tasks", "ideas")
                                      if any(x["column"] == c for x in board["cards"])), "ideas")
    cards = [c for c in board["cards"] if c["column"] == column]
    if column == "done":
        cards.reverse()
    page = min(view.get("p", 0), max(len(cards) - 1, 0) // PAGE)
    count = {c: sum(x["column"] == c for x in board["cards"]) for c in COLUMNS}
    out = bars([button(f"{c.title()} {count[c]}", "go", {**at, "col": c}, pressed="true" if c == column else "false")
                for c in COLUMNS], 3)
    rows = []
    for c in cards[page * PAGE:(page + 1) * PAGE]:
        s = session_of(c, facts, view.get("m"))
        steps = c.get("checklist") or []
        end = s["status"] if s else f"{sum(x['done'] for x in steps)}/{len(steps)}" if steps else None
        rows.append(node("row", clip(f"#{c['id']} {c['title']}", 120), end=end, tone=TONES.get(column),
                         kids=[button("Open", "go", {**at, "col": column, "p": page, "c": c["id"]})]))
    out.append(node("list", kids=rows) if rows else node("para", "No cards here."))
    nav = [button("Newer" if column == "done" else "Previous", "go", {**at, "col": column, "p": page - 1})] if page else []
    if (page + 1) * PAGE < len(cards):
        nav.append(button("More", "go", {**at, "col": column, "p": page + 1}))
    out += bars(nav) if nav else []
    out += bars([words("New idea", "idea", "accent"), button("Board settings", "go", {**at, "set": True}),
                 button("All boards", "go", {}, icon="back")])
    return out


def card_view(view, card, facts):
    i, column = str(card["id"]), card["column"]
    at = {k: view[k] for k in ("m", "s", "col", "p") if k in view}
    s = session_of(card, facts, view.get("m"))
    out = bars([button("Board", "go", at, icon="back"), button("Refresh", "go", view, icon="refresh")])
    out.append(node("para", clip(f"#{i} {card['title']}", 300), role="heading"))
    out.append(node("para", " · ".join(filter(None, [column.title(), card.get("project"),
                                        "queued" if card.get("queued") else None,
                                        "secure" if card.get("secure") else None]))[:500]))
    if s:
        out.append(node("list", kids=[node("row", "Open its session", end=s["status"], href=s["id"], icon="chat")]))
    for label, key in (("Stuck", "stuck"), ("Result", "result"), ("Sent back", "feedback"), ("Merging", "merging")):
        if card.get(key):
            out.append(group(label, [node("para", clip(card[key], 2000))]))

    move = lambda label, to, *more, **a: act(label, "move", i, to, *more, **a)
    do = []
    if column in ("ideas", "tasks"):
        do += [act("Plan", "plan", i, slow=True, tone="accent")]
        if column == "ideas":
            do += [act("Just do it", "just-do", i, slow=True, confirm="Start now"), move("To Tasks", "tasks")]
        else:
            do += [act("Start", "start", i, slow=True, tone="accent", confirm="Start work"),
                   move("I'll do it", "executing", "--no-start"), move("To Ideas", "ideas")]
        do += [move("To top", column, "--top")]
    elif column in ("executing", "stuck"):
        do += [act("Resume session", "resume", i, slow=True), move("To Tasks", "tasks"),
               words("Stuck", "stuck") if column == "executing" else move("To Executing", "executing", "--no-start")]
        if card.get("queued"):
            do += [act("Start now", "now", i, slow=True, confirm="Don't wait")]
    elif column == "review":
        branch = (card.get("work") or {}).get("branch")
        do += [act("Accept", "accept", i, slow=True, tone="ok", confirm="Merge and push")]
        if not branch and card.get("project"):
            do += [act("Let Claude check", "accept", i, "--check", slow=True),
                   act("Just accept", "accept", i, "--just", slow=True, confirm="No merge")]
        do += [words("Send back", "back", "warn"), words("Back and start", "again")]
    else:
        do += [move("To Tasks", "tasks")]
    out += bars(do, 3)

    text_at = len(out)  # the description goes here, as long as there is room
    steps = card.get("checklist") or []
    rows = [node("row", clip(x["text"], 80), icon="check" if x["done"] else "minus", tone="ok" if x["done"] else None,
                 kids=[act("Undo" if x["done"] else "Done", "step", i, "undo" if x["done"] else "done", str(n))])
            for n, x in enumerate(steps, 1)]
    out.append(group(f"Steps {sum(x['done'] for x in steps)}/{len(steps)}",
                     ([node("list", kids=rows[:24])] if rows else []) + bars([words("Add step", "step"),
                      button("Change steps", "go", {**view, "steps": True})]), "open" if rows else "closed"))
    needs = [node("bar", kids=[node("chip", f"waits for #{x['id']}"), act("Remove", "needs", i, "rm", str(x["id"]))])
             for x in card.get("needs") or []]
    out.append(group("Depends on", needs + bars([words("Add", "need")]), "closed"))

    choice = card.get("choice") or {}
    conf = []
    for key in ("model", "effort"):
        values = [v for v in SETUP[key] if v]
        conf.append(node("para", f"{key.title()} of the work: {choice.get(key) or 'Claude’s settings'}"))
        conf += bars([act(v or "Default", "edit", i, f"--{key}={v}", pressed="true" if choice.get(key, "") == v else "false")
                      for v in ["", *values]], 4)
    conf += bars([act("Full setup", "edit", i, "--lean" if card.get("full") else "--full", pressed="true" if card.get("full") else "false"),
                  act("Secure", "edit", i, "--no-secure" if card.get("secure") else "--secure",
                      pressed="true" if card.get("secure") else "false", confirm="Change it")])
    conf += bars([words("Title", "title"), words("Description", "desc"), words("Add to text", "append"),
                  words("Project folder", "project"), words("Branch", "branch"), words("Target", "target")], 3)
    out.append(group("Card settings", conf, "closed"))
    out += bars([act("Delete card", "rm", i, tone="danger", confirm="Delete for good")])
    description = card.get("description") or ""
    room = 14500 - len(json.dumps(out))  # a part holds 16 KiB
    if description and room > 200:
        shown = description[:min(room, 7600)]
        while len(json.dumps(shown)) > room:
            shown = shown[: len(shown) * 3 // 4]
        more = [node("para", "… (cut; see the board for the rest)")] if len(shown) < len(description) else []
        out.insert(text_at, group("Description", [node("para", shown[x:x + 1900]) for x in range(0, len(shown), 1900)] + more))
    return out


def steps_view(view, card):
    i = str(card["id"])
    back = {k: v for k, v in view.items() if k != "steps"}
    out = bars([button("Card", "go", back, icon="back")])
    steps, page = card.get("checklist") or [], view.get("sp", 0)
    for n, x in list(enumerate(steps, 1))[page * 8:(page + 1) * 8]:
        out.append(node("card", kids=[node("para", clip(f"{n}. {x['text']}", 300)),
                                      node("bar", kids=[words("Reword", "editstep", n=n),
                                        act("Remove", "step", i, "rm", str(n), confirm="Remove it")])]))
    nav = [button("Previous", "go", {**view, "sp": page - 1})] if page else []
    if (page + 1) * 8 < len(steps):
        nav.append(button("More", "go", {**view, "sp": page + 1}))
    return out + (bars(nav) if nav else [])


def sessions_view(state, back, kind):
    # Herdr takes the request for a space it has open: this one, when it is of this computer.
    local = back["s"] if not back["m"] else next((b["id"] for m, b in all_boards(state) if not m), None)
    out = bars([button("Settings", "go", back, icon="back")])
    out.append(node("para", f"Sessions: {KINDS[kind]}", role="heading"))
    now = setup_of(kind)
    for key, values in SETUP.items():
        if kind == "work" and key != "mode":
            values = ["task", *values]
        out.append(node("para", {"model": "Model", "effort": "Effort", "mode": "Permissions"}[key]))
        out += bars([button({"": "Default", "task": "By task", "manual": "Ask", "acceptEdits": "Accept edits"}.get(v, v), "setup",
                            {"space": local, "kind": kind, "setup": {**now, key: v}},
                            pressed="true" if now[key] == v else "false",
                            disabled=None if local else "No board on this machine") for v in values], 4)
    return out


def settings_view(state, view, board):
    """The board's GitHub links, and the way to the Sessions settings. One kind at a time: a part holds 16 KiB."""
    at = {"m": view.get("m"), "s": view["s"]}
    kind = view.get("kind")
    if kind:
        return sessions_view(state, {**at, "set": True}, kind)
    out = bars([button("Board", "go", at, icon="back")])
    out.append(node("para", "Sessions of this computer", role="heading"))
    out += bars([button(name, "go", {**at, "set": True, "kind": k}) for k, name in KINDS.items()], 2)
    links = kanban(view.get("m"), [f"--space={view['s']}", "github", "ls"]).get("links", [])
    for link in links[:4]:
        repo, kids = link["repo"], []
        for flag, key, name, values in LINK:
            now = link.get(key)
            following = values[(values.index(now) + 1) % len(values)] if now in values else values[0]
            kids.append(node("bar", kids=[node("chip", clip(f"{name}: {now}", 60)),
                                        act(f"Set {following}", "github", "set", f"--{flag}={following}", "--", repo, confirm="Change")]))
        kids += bars([words("By label", "label", repo=repo),
                      act("Unlink repo", "github", "rm", "--", repo, tone="danger", confirm="Unlink")])
        out.append(group(f"GitHub: {repo}", kids, "closed"))
    out += bars([words("Link a repo", "repo"), act("Check issues now", "github", "check", slow=True)])
    return out


def page(state, facts):
    view = state.data.get("view") or {}
    out = []
    pending = state.data.get("pending")
    if pending:
        out.append(node("card", tone="accent", kids=[node("para", f"Waiting in Asks: {TEXTS[pending['kind']][0]}"),
                                        node("bar", kids=[button("Cancel", "cancel")])]))
    message = state.data.get("message")
    if message and time.time() - message["at"] < 60:
        out.append(node("card", tone=message["tone"], kids=[node("para", message["text"])]))
    for job in jobs(state)[:3]:
        done = "ended" in job
        kids = [node("para", clip(f"{job['label']}: {job['text'] if done else 'working…'}", 600))]
        out.append(node("card", tone=("ok" if job["ok"] else "danger") if done else "accent", kids=kids))
    if not view.get("s"):
        return out + boards_view(state)
    board = kanban(view.get("m"), [f"--space={view['s']}", "ls"])
    if view.get("set"):
        return out + settings_view(state, view, board)
    if view.get("c"):
        card = next((c for c in board["cards"] if c["id"] == view["c"]), None)
        if card:
            return out + (steps_view(view, card) if view.get("steps") else card_view(view, card, facts))
    return out + board_view(state, view, board, facts)


def main():
    facts = json.load(sys.stdin)
    state = State(facts["trick"]["state"])
    trigger = facts.get("trigger") or {}
    try:
        if trigger.get("kind") == "tap":
            pending = state.data.get("pending")
            if (trigger.get("node") or "").startswith("asks/"):
                if pending and trigger["node"] == f"asks/{pending['key']}":
                    state.data.pop("pending")
                    text = (trigger.get("value") or {}).get("text")
                    if trigger.get("intent") != "dismiss" and text:
                        state.data["view"] = pending["view"]
                        answer(state, pending, text)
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
        asks = [{"key": pending["key"], "title": title, "summary": summary, "text": "required"}]
    state.save()
    print(json.dumps({"v": 1, "asks": asks, "parts": [
        {"at": "session", "id": "main", "name": "Kanban", "icon": "flag", "badge": {"count": waiting},
         "subtitle": f"{waiting} waiting for you", "view": view[:24]},
        {"at": "dashboard", "id": "kanban", "item": {"label": "Kanban", "icon": "flag", "badge": waiting}},
    ]}))


if __name__ == "__main__":
    if sys.argv[1:2] == ["--job"]:
        run_job(sys.argv[2])
    else:
        main()
