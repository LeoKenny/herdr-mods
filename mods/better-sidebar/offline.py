#!/usr/bin/env python3
# Claude sessions on this machine that aren't running, for the better-sidebar mod.
# The mod runs it on every machine with exec(..., { on }), passing this file as -c.
#   list            prints {"sessions": [...]} as JSON. Reads only (plus a cache file).
#   delete <id>     removes everything Claude Code keeps for that session on this machine
#                   (see delete() below) and its restore record.
#   kill <terminal> stops the Claude session running in that Herdr terminal, then deletes
#                   it like delete (the mod closes the terminal afterwards).
#   forget <record> drops a restore record that has no session id.
#   refresh         restore, then list, in one run: what the mod calls. restore's report goes to
#                   stderr.
#   restore [--dry] resumes cut-off sessions in their terminals. Exits 2 while a record still
#                   waits on its terminal (gone, busy, send failed), 0 when nothing waits. The
#                   mod runs it on every refresh; a record is dropped only once it is sent.
#   track start|end the Claude Code SessionStart/SessionEnd hook that writes the records.
#
# Records: SessionStart writes sessions/<id>.json (terminal, folder, Herdr space and its name).
# One left there while its session isn't running means the session was cut off (Interrupted).
# A clean SessionEnd moves it to closed/<id>.json, so a closed session keeps its space. A
# closed record lasts as long as its transcript.
import contextlib, fcntl, glob, json, os, re, shlex, shutil, signal, subprocess, sys, time

HOME = os.path.expanduser("~")
CLAUDE = os.path.join(HOME, ".claude")
PROJECTS = os.path.join(CLAUDE, "projects")
RECORDS = os.path.join(HOME, ".local/state/claude-restore/sessions")
CLOSED = os.path.join(HOME, ".local/state/claude-restore/closed")
CACHE = os.path.join(HOME, ".cache/claude-offline/meta.json")
# Where Claude Code keeps per-session scratch output (overridable for tests).
TMPROOT = os.environ.get("CLAUDE_OFFLINE_TMP") or f"/tmp/claude-{os.getuid()}"
SHELLS = {"zsh", "bash", "fish", "sh", "dash"}
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
HEAD_LINES = 400  # the first prompt and folder are near the top


def load(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def drop_record(path):
    try:
        os.remove(path)
    except OSError:
        pass


def hc_get(term, timeout=10):
    exe = shutil.which("hc") or os.path.join(HOME, ".local/bin/hc")
    try:
        r = subprocess.run([exe, "get", term, "--json"], capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.SubprocessError):
        return None
    if r.returncode != 0:
        return None
    try:
        return json.loads(r.stdout)
    except ValueError:
        return None


def alive(pid, proc_start):
    try:
        with open(f"/proc/{int(pid)}/stat") as f:
            stat = f.read()
    except (OSError, ValueError, TypeError):
        if not os.path.isdir("/proc"):  # no procfs: just ask whether the pid exists
            try:
                os.kill(int(pid), 0)
                return True
            except (OSError, ValueError, TypeError):
                return False
        return False
    fields = stat.rsplit(")", 1)[1].split()
    if fields[0] == "Z":  # exited, not yet reaped
        return False
    # Field 22 (start time) guards against a reused pid.
    return not proc_start or str(proc_start) == fields[19]


def running_ids():
    ids = set()
    for p in glob.glob(os.path.join(CLAUDE, "sessions", "*.json")):
        s = load(p)
        if isinstance(s, dict) and s.get("sessionId") and alive(s.get("pid"), s.get("procStart")):
            ids.add(s["sessionId"])
    return ids


def bridge(v):
    # claude.ai ids come as cse_<x> or session_<x>: compare the <x>.
    return str(v).split("_", 1)[-1] if v else ""


def prompt_text(msg):
    c = (msg or {}).get("content")
    if isinstance(c, list):
        c = " ".join(x.get("text", "") for x in c if isinstance(x, dict) and x.get("type") == "text")
    if not isinstance(c, str):
        return ""
    c = c.strip()
    if not c or c.startswith("<") or c.startswith("This session is being continued"):
        return ""
    return " ".join(c.split())[:200]


def scan(path):
    """What the list needs from one transcript, in one pass with cheap substring checks."""
    m = {"cwd": "", "entry": "", "prompt": "", "custom": "", "ai": "", "last": "", "user": False, "bridges": []}
    try:
        with open(path, "rb") as f:
            for n, raw in enumerate(f):
                head = n < HEAD_LINES
                if not head and b'-title"' not in raw and b'"last-prompt"' not in raw and b'"bridge-session"' not in raw:
                    continue
                try:
                    e = json.loads(raw)
                except ValueError:
                    continue
                if not isinstance(e, dict):
                    continue
                t = e.get("type")
                if t == "custom-title" and e.get("customTitle"):
                    m["custom"] = e["customTitle"]
                elif t == "ai-title" and e.get("aiTitle"):
                    m["ai"] = e["aiTitle"]
                elif t == "bridge-session" and e.get("bridgeSessionId"):
                    b = bridge(e["bridgeSessionId"])
                    if b and b not in m["bridges"]:
                        m["bridges"].append(b)
                elif t == "last-prompt" and e.get("lastPrompt"):
                    m["last"] = " ".join(str(e["lastPrompt"]).split())[:200]
                    m["user"] = True
                if not head:
                    continue
                if not m["cwd"] and e.get("cwd"):
                    m["cwd"] = e["cwd"]
                if not m["entry"] and e.get("entrypoint"):
                    m["entry"] = e["entrypoint"]
                if t == "user" and not e.get("isMeta") and not e.get("isSidechain"):
                    # Any message counts, so worker sessions (whose first message is an agent
                    # message, starting with "<") are listed too.
                    m["user"] = True
                    if not m["prompt"]:
                        m["prompt"] = prompt_text(e.get("message"))
    except OSError:
        return None
    return m


def where_name(info):
    """The Herdr space a terminal is in, by name: the first part of its `where` label."""
    where = ((info or {}).get("labels") or {}).get("where") or ""
    return where.split(" / ")[0].strip()


def herdr_space_names():
    """{Herdr space id: name} from the labels of every terminal, finished ones included, so a
    space whose terminals have all finished still has the name it had."""
    out = {}
    exe = shutil.which("hc") or os.path.join(HOME, ".local/bin/hc")
    try:
        r = subprocess.run([exe, "ls", "--all", "--json"], capture_output=True, text=True, timeout=15, stdin=subprocess.DEVNULL)
        terms = json.loads(r.stdout).get("terminals", []) if r.returncode == 0 else []
    except (OSError, subprocess.SubprocessError, ValueError, AttributeError):
        return out
    for t in terms:
        info = hc_get(t.get("address") or "") or {}
        sp = (info.get("labels") or {}).get("herdr.space") or ""
        name = where_name(info)
        if sp and name and sp not in out:
            out[sp] = name
    return out


def save_record(path, r):
    try:
        tmp = path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(r, f)
        os.replace(tmp, path)
    except OSError:
        pass


def closed_spaces(files, name_of):
    """{session id: (Herdr space, its name)} from the closed records; drops records whose
    transcript is gone (Claude Code's own cleanup, or a delete elsewhere)."""
    out = {}
    for rp in glob.glob(os.path.join(CLOSED, "*.json")):
        sid = os.path.basename(rp)[:-5]
        if sid not in files:
            try:
                os.remove(rp)
            except OSError:
                pass
            continue
        r = load(rp)
        if isinstance(r, dict) and r.get("space"):
            out[sid] = (r["space"], name_of(rp, r, r["space"]))
    return out


def close_record(path, ended):
    """Moves a session record to closed/, stamped with when it ended."""
    r = load(path)
    try:
        if isinstance(r, dict) and UUID.match(r.get("session_id") or ""):
            r["ended"] = ended
            os.makedirs(CLOSED, exist_ok=True)
            tmp = os.path.join(CLOSED, r["session_id"] + ".json.tmp")
            with open(tmp, "w") as f:
                json.dump(r, f)
            os.replace(tmp, os.path.join(CLOSED, r["session_id"] + ".json"))
        os.remove(path)
    except OSError:
        pass


def transcripts():
    """{session id: path} for top-level transcripts (not subagents' files)."""
    out = {}
    for p in glob.glob(os.path.join(PROJECTS, "*", "*.jsonl")):
        sid = os.path.basename(p)[:-6]
        if UUID.match(sid):
            out[sid] = p
    return out


def listing():
    cache = load(CACHE)
    if not isinstance(cache, dict):
        cache = {}
    fresh = {}

    def meta(path):
        try:
            st = os.stat(path)
        except OSError:
            return None
        key = f"v3:{int(st.st_mtime)}:{st.st_size}"
        c = cache.get(path)
        if not (isinstance(c, dict) and c.get("key") == key):
            c = {"key": key, "m": scan(path)}
        fresh[path] = c
        if not c["m"]:
            return None
        bridges.update(c["m"].get("bridges") or [])
        return dict(c["m"], updated=int(st.st_mtime * 1000))

    running = running_ids()
    files = transcripts()
    # claude.ai (Remote Control) ids this machine has a session for: the Remote section skips them.
    bridges = set()
    for p in glob.glob(os.path.join(CLAUDE, "sessions", "*.json")) + glob.glob(os.path.join(CLAUDE, "jobs", "*", "state.json")):
        s = load(p)
        if isinstance(s, dict) and s.get("bridgeSessionId"):
            bridges.add(bridge(s["bridgeSessionId"]))
    # A running session's transcript isn't read again, but the ids found in it before still count.
    for sid in running:
        c = cache.get(files.get(sid))
        if isinstance(c, dict) and c.get("m"):
            fresh[files[sid]] = c
            bridges.update(c["m"].get("bridges") or [])
    out, taken = [], set()

    # A space's name for a record: the one it has, else the name herdr shows for the space
    # now (its terminals' labels, finished ones too), else the folder. Saved to the record,
    # so each record is looked up once.
    lookup = []

    def name_of(path, r, space, info=None):
        if r.get("space_name"):
            return r["space_name"]
        name = where_name(info)
        if not name:
            if not lookup:
                lookup.append(herdr_space_names())
            name = lookup[0].get(space, "")
        name = name or os.path.basename((r.get("cwd") or "").rstrip("/")) or "Unnamed"
        r["space_name"] = name
        save_record(path, r)
        return name

    # Interrupted: restore records whose session isn't running.
    for rp in sorted(glob.glob(os.path.join(RECORDS, "*.json"))):
        r = load(rp)
        if not isinstance(r, dict):
            continue
        sid, term = r.get("session_id") or "", r.get("terminal") or ""
        if not term or sid in running:
            continue
        info = hc_get(term)
        fg = (info or {}).get("foreground") or {}
        if fg.get("name") == "claude":
            running.add(sid)  # Claude is up in that terminal again: online, not closed
            continue
        if UUID.match(sid) and sid not in files:
            # No transcript: no prompt was ever sent in that session, so there is nothing to resume.
            drop_record(rp)
            continue
        if info is None:
            reason = "terminal gone"
        elif fg.get("name") in SHELLS and info.get("state") == "live":
            reason = "waiting to restore"
        else:
            reason = f"terminal busy ({fg.get('name') or 'unknown'})"
        m = meta(files[sid]) if sid in files else None
        cwd = r.get("cwd") or (m or {}).get("cwd") or ""
        space = r.get("space") or ((info or {}).get("labels") or {}).get("herdr.space", "")
        here = info if ((info or {}).get("labels") or {}).get("herdr.space") == space else None
        out.append({
            "id": sid if UUID.match(sid) else "",
            "record": os.path.basename(rp)[:-5],
            "kind": "interrupted",
            "custom": (m or {}).get("custom", ""),
            "ai": (m or {}).get("ai", ""),
            "prompt": (m or {}).get("prompt") or (m or {}).get("last", ""),
            "cwd": cwd,
            "cwd_ok": bool(cwd) and os.path.isdir(cwd),
            "updated": (m or {}).get("updated") or int(r.get("started", 0)) * 1000,
            "terminal": term,
            "space": space,
            "space_name": name_of(rp, r, space, here) if space else "",
            "reason": reason,
        })
        taken.add(sid)

    # Closed: every other transcript that isn't running, has a prompt someone typed,
    # and wasn't a headless (`claude -p`, SDK) run. Its space comes from its closed record.
    spaces = closed_spaces(files, name_of)
    for sid, p in files.items():
        if sid in running or sid in taken:
            continue
        m = meta(p)
        if not m or not m["user"] or m["entry"].startswith("sdk"):
            continue
        out.append({
            "id": sid,
            "kind": "closed",
            "custom": m["custom"],
            "ai": m["ai"],
            "prompt": m["prompt"] or m["last"],
            "cwd": m["cwd"],
            "cwd_ok": bool(m["cwd"]) and os.path.isdir(m["cwd"]),
            "updated": m["updated"],
            "space": spaces.get(sid, ("", ""))[0],
            "space_name": spaces.get(sid, ("", ""))[1],
        })

    out.sort(key=lambda s: s["updated"], reverse=True)
    if fresh != cache:
        try:
            os.makedirs(os.path.dirname(CACHE), exist_ok=True)
            tmp = CACHE + ".tmp"
            with open(tmp, "w") as f:
                json.dump(fresh, f)
            os.replace(tmp, CACHE)
        except OSError:
            pass
    # Running ids too: another machine may hold a copy of a transcript running here.
    print(json.dumps({"home": HOME, "running": sorted(running), "bridges": sorted(bridges), "sessions": out}))


def delete(sid):
    if not UUID.match(sid):
        raise SystemExit("not a session id")
    if sid in running_ids():
        raise SystemExit("session is running")
    removed = []

    def rm(path):
        if os.path.islink(path) or os.path.isfile(path):
            os.remove(path)
        elif os.path.isdir(path):
            shutil.rmtree(path)
        else:
            return
        removed.append(path.replace(HOME, "~", 1))

    def owns(state_file):
        s = load(state_file)
        return isinstance(s, dict) and sid in (s.get("sessionId"), s.get("resumeSessionId"))

    # The transcript and its side folder (subagents, tool output).
    for p in glob.glob(os.path.join(PROJECTS, "*", sid + ".jsonl")) + glob.glob(os.path.join(PROJECTS, "*", sid)):
        rm(p)
    # Backups of edited files (rewind), the environment snapshot, the debug log.
    rm(os.path.join(CLAUDE, "file-history", sid))
    rm(os.path.join(CLAUDE, "session-env", sid))
    rm(os.path.join(CLAUDE, "debug", sid + ".txt"))
    # Background job folder: named by the id's first 8 characters; only if it's this session's.
    job = os.path.join(CLAUDE, "jobs", sid[:8])
    if os.path.isdir(job) and (owns(os.path.join(job, "state.json")) or not os.path.exists(os.path.join(job, "state.json"))):
        rm(job)
    # Leftover "running" files from a cut-off run.
    for p in glob.glob(os.path.join(CLAUDE, "sessions", "*.json")):
        if owns(p):
            rm(p)
            for key in glob.glob(p[:-5] + ".*.key"):
                rm(key)
    # Scratchpad and task output under /tmp/claude-<uid>/<project>/<id>.
    for p in glob.glob(os.path.join(TMPROOT, "*", sid)):
        rm(p)
    # The restore record, and the closed one.
    rm(os.path.join(RECORDS, sid + ".json"))
    rm(os.path.join(CLOSED, sid + ".json"))
    # Prompt history: one shared file, rewritten without this session's lines.
    lines = drop_history(sid)
    print(json.dumps({"removed": removed, "history_lines": lines}))


def stop(term):
    """Stops the Claude running in a terminal and returns its session id."""
    # The terminal's foreground Claude process, and its session from ~/.claude/sessions/<pid>.json.
    if not re.match(r"^[\w.-]+$", term):
        raise SystemExit("bad terminal")
    fg = ((hc_get(term) or {}).get("foreground")) or {}
    pid = fg.get("pid")
    if fg.get("name") != "claude" or not pid:
        raise SystemExit("no Claude running in that terminal")
    s = load(os.path.join(CLAUDE, "sessions", f"{int(pid)}.json")) or {}
    sid = s.get("sessionId") or ""
    if not UUID.match(sid):
        raise SystemExit("can't tell which session that Claude runs")
    start = s.get("procStart")
    # TERM first so Claude exits cleanly; KILL if it's still up after 10 s.
    for sig, wait in ((signal.SIGTERM, 10), (signal.SIGKILL, 5)):
        try:
            os.kill(int(pid), sig)
        except ProcessLookupError:
            break
        end = time.time() + wait
        while time.time() < end and alive(pid, start):
            time.sleep(0.2)
        if not alive(pid, start):
            break
    if alive(pid, start):
        raise SystemExit("Claude didn't stop")
    return sid


def kill(term):
    """Stops the terminal's Claude and deletes its session."""
    delete(stop(term))


def close(term):
    """Stops the terminal's Claude and keeps its session, as closed in its space
    (the SessionEnd hook may not get to run when Claude is signalled)."""
    sid = stop(term)
    p = os.path.join(RECORDS, sid + ".json")
    if os.path.exists(p):
        close_record(p, int(time.time()))
    print(json.dumps({"closed": sid}))


def drop_history(sid):
    """Rewrites ~/.claude/history.jsonl without sid's lines, after a dated backup.
    Running sessions append to it: if it grows while rewriting, try again."""
    path = os.path.join(CLAUDE, "history.jsonl")
    needle = f'"sessionId":"{sid}"'.encode()
    for _ in range(5):
        try:
            st = os.stat(path)
            with open(path, "rb") as f:
                data = f.read()
        except OSError:
            return 0
        if needle not in data and sid.encode() not in data:
            return 0
        keep, dropped = [], 0
        for line in data.splitlines(keepends=True):
            try:
                if json.loads(line).get("sessionId") == sid:
                    dropped += 1
                    continue
            except (ValueError, AttributeError):
                pass
            keep.append(line)
        if not dropped:
            return 0
        bdir = os.path.join(HOME, ".cache/claude-offline/history-backups")
        os.makedirs(bdir, exist_ok=True)
        now = time.time()
        for old in glob.glob(os.path.join(bdir, "*.jsonl")):
            if now - os.path.getmtime(old) > 14 * 86400:
                os.remove(old)
        with open(os.path.join(bdir, time.strftime("%Y%m%d-%H%M%S-") + sid[:8] + ".jsonl"), "wb") as f:
            f.write(data)
        tmp = path + ".offline-tmp"
        with open(tmp, "wb") as f:
            f.write(b"".join(keep))
        os.chmod(tmp, st.st_mode & 0o777)
        if os.stat(path).st_size == st.st_size:
            os.replace(tmp, path)
            return dropped
        os.remove(tmp)
    return 0


def hc_send(term, text):
    exe = shutil.which("hc") or os.path.join(HOME, ".local/bin/hc")
    # Sent from inside a Herdr terminal, hc wraps the text in <hc from="tN"> as a message
    # between agents, which a shell can't run. Send it as plain typing.
    env = {k: v for k, v in os.environ.items() if k != "HC_TERMINAL_ID"}
    try:
        r = subprocess.run([exe, "send", term, text], capture_output=True, text=True, timeout=10, env=env)
        return r.returncode == 0, r.stderr.strip()
    except (OSError, subprocess.SubprocessError) as e:
        return False, str(e)


@contextlib.contextmanager
def restore_lock():
    """Yields whether this is the only restore on the machine now: two at once (two views, or two
    computers connected to it) would both type the command."""
    os.makedirs(os.path.dirname(RECORDS), exist_ok=True)
    with open(os.path.join(os.path.dirname(RECORDS), "restore.lock"), "w") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            yield False
        else:
            yield True


def restore(dry=False):
    with restore_lock() as alone:
        if alone:
            return restore_all(dry)
    print(json.dumps({"restored": [], "kept": [], "dropped": [], "dry": dry}))
    return False


def restore_all(dry):
    # After a reboot or crash, Herdr brings terminals back as idle shells. For each restore
    # record whose terminal is an idle shell again, type `claude --resume <id>` there (or
    # `claude --continue` for a record without an id) and move the record to closed/, so the
    # session keeps its space until its own SessionStart (or for good, if it never starts).
    # Anything else (Claude already up, terminal busy or gone, folder missing) keeps its record,
    # so the session stays in Interrupted. Returns True while a record waits on its terminal (gone,
    # busy or a failed send), so the caller can try again later; the mod does that.
    by_term = {}
    for rp in glob.glob(os.path.join(RECORDS, "*.json")):
        r = load(rp)
        if isinstance(r, dict) and r.get("terminal"):
            by_term.setdefault(r["terminal"], []).append((rp, r))
    known, live = transcripts(), running_ids()
    done, kept, dropped = [], [], []
    for term, group in sorted(by_term.items()):
        info = hc_get(term)
        fg = (info or {}).get("foreground") or {}
        if info is None:
            kept.append({"terminal": term, "reason": "terminal gone"})
            continue
        if fg.get("name") == "claude":
            kept.append({"terminal": term, "reason": "claude running"})
            continue
        if fg.get("name") not in SHELLS or info.get("state") != "live":
            kept.append({"terminal": term, "reason": f"busy ({fg.get('name')})"})
            continue
        rp, newest = max(group, key=lambda g: g[1].get("started", 0))
        cwd = newest.get("cwd") or info.get("cwd") or HOME
        if not os.path.isdir(cwd):
            kept.append({"terminal": term, "reason": "folder missing"})
            continue
        sid = newest.get("session_id") or ""
        if sid in live:
            # Suspended (Ctrl-Z) in that shell, or resumed elsewhere: never a second process on it.
            kept.append({"terminal": term, "reason": "claude running"})
            continue
        if UUID.match(sid) and sid not in known:
            # Never resumed from here: its transcript is gone, so `claude --resume` would only fail.
            if not dry:
                for p, _ in group:
                    drop_record(p)
            dropped.append({"terminal": term, "session": sid})
            continue
        cmd = f"cd {shlex.quote(cwd)} && " + (f"claude --resume {sid}" if UUID.match(sid) else "claude --continue")
        if not dry:
            ok, err = hc_send(term, cmd)
            if not ok:
                kept.append({"terminal": term, "reason": f"send failed: {err}"})
                continue
            for p, _ in group:
                close_record(p, int(time.time()))
        done.append({"terminal": term, "session": sid, "cwd": cwd})
    print(json.dumps({"restored": done, "kept": kept, "dropped": dropped, "dry": dry}))
    return not dry and any(k["reason"].startswith(("terminal gone", "busy", "send failed")) for k in kept)


def track(action):
    # Claude Code SessionStart/SessionEnd hook: SessionStart records which Herdr terminal
    # and space run the session; a clean SessionEnd moves the record to closed/. A record
    # left behind means the session was cut off. Never fails and prints nothing, so it
    # can't disturb Claude Code.
    try:
        data = json.loads(sys.stdin.read() or "{}")
        sid = data.get("session_id") or ""
        term = os.environ.get("HC_TERMINAL_ID", "")
        if not sid or not term:
            return
        os.makedirs(RECORDS, exist_ok=True)
        now = int(time.time())
        mine = os.path.join(RECORDS, sid + ".json")
        if action == "end" and os.path.exists(mine):
            close_record(mine, now)
        if action == "start":
            others = [p for p in glob.glob(os.path.join(RECORDS, "*.json"))
                      if p != mine and (load(p) or {}).get("terminal") == term]
            # A Claude started by the terminal's own one (`claude -p` in a tool call) has the same
            # terminal id: the terminal stays the outer session's. /clear isn't that: the same
            # Claude goes on with a new id.
            if others and data.get("source") != "clear":
                live = running_ids()
                if any(os.path.basename(p)[:-5] in live for p in others):
                    return
            # Any other record of this terminal is over now. Kept as closed, with its space.
            for p in others:
                close_record(p, now)
            # Less than the hook's own time limit, so a stuck hc can't lose the record.
            info = hc_get(term, timeout=4) or {}
            entry = {
                "session_id": sid,
                "terminal": term,
                "cwd": data.get("cwd") or os.getcwd(),
                "started": int(time.time()),
                "space": (info.get("labels") or {}).get("herdr.space", ""),
                "space_name": where_name(info),
            }
            save_record(mine, entry)
            # Running again: the new record holds its space until it ends.
            if os.path.exists(mine):
                drop_record(os.path.join(CLOSED, sid + ".json"))
    except Exception:
        pass


def forget(record):
    # A restore record without a session id (backfilled): drop the record only.
    if not re.match(r"^[\w.-]+$", record):
        raise SystemExit("bad record name")
    p = os.path.join(RECORDS, record + ".json")
    if os.path.exists(p):
        os.remove(p)
    print(json.dumps({"forgot": record}))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "list"
    if cmd == "list":
        listing()
    elif cmd == "refresh":
        # A restore that fails must not hide the list.
        with contextlib.redirect_stdout(sys.stderr):
            try:
                restore()
            except Exception as e:
                print(f"restore: {e}")
        listing()
    elif cmd == "delete" and len(sys.argv) > 2:
        delete(sys.argv[2])
    elif cmd == "kill" and len(sys.argv) > 2:
        kill(sys.argv[2])
    elif cmd == "close" and len(sys.argv) > 2:
        close(sys.argv[2])
    elif cmd == "forget" and len(sys.argv) > 2:
        forget(sys.argv[2])
    elif cmd == "restore":
        # Exit 2 while records still wait on their terminals; 0 once nothing is left to do.
        raise SystemExit(2 if restore(dry="--dry" in sys.argv[2:]) else 0)
    elif cmd == "track" and len(sys.argv) > 2:
        track(sys.argv[2])
    else:
        raise SystemExit("usage: offline.py list | refresh | delete <session-id> | kill <terminal> | close <terminal> | forget <record> | restore [--dry] | track start|end")
