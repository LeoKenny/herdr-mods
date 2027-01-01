#!/usr/bin/env python3
"""Measures what a Claude Code plugin costs or saves on real tasks of this repo. See README.md.

  run.py selftest          the hidden tests fail on BASE and pass on the real change (no API)
  run.py run [--workers N] every run that results.jsonl doesn't have yet; waits out usage limits
  run.py rejudge           judges the failed runs again after a hidden test changed (not while `run` is going)
  run.py report            the tables, from results.jsonl
"""
import argparse, concurrent.futures as cf, glob, json, os, random, re, shutil, signal, statistics as st, subprocess, sys, threading, time, uuid
from collections import defaultdict
from pathlib import Path

from tasks import BASE, TASKS

HERE = Path(__file__).resolve().parent
RESULTS = HERE / "results.jsonl"
WORK = Path.home() / ".cache/skill-bench"          # workspaces while they run, and what each run said and changed
PLUGIN = "ponytail@ponytail"
MODELS, EFFORTS, REPEATS = ["haiku", "sonnet", "opus"], ["medium", "high"], 3
ARMS = {"disabled": (False, "off"), "off": (True, "off"), "full": (True, "full")}   # plugin enabled, its mode
TIMEOUT = 40 * 60
PAUSE_AT = 0.92      # of a usage window: starts no new run then, so that few are cut off and the user can still work
lock = threading.Lock()
judging = threading.Semaphore(2)     # test suites at once, so that they don't slow the sessions down
pause_until = 0.0


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def git(cwd, *args):
    return subprocess.run(["git", "-c", "user.name=bench", "-c", "user.email=bench@localhost", *args],
                          cwd=cwd, capture_output=True, text=True, check=True).stdout


def workspace():
    """BASE as a repo of one commit, so that the later history with the solutions isn't in it."""
    w = WORK / "w" / uuid.uuid4().hex[:8]
    w.mkdir(parents=True)
    tar = subprocess.run(["git", "archive", BASE], cwd=HERE.parent, capture_output=True, check=True).stdout
    subprocess.run(["tar", "x", "-C", w], input=tar, check=True)
    git(w, "init", "-q", "-b", "main"); git(w, "add", "-A"); git(w, "commit", "-qm", "base"); git(w, "tag", "bench-base")
    return w


def settings(arm):
    """The user's own settings without hooks (they would put the runs on the board and in the sidebar) and
    without the model and effort defaults, with the plugin on or off."""
    s = json.loads((Path.home() / ".claude/settings.json").read_text())
    for k in ("hooks", "autoMode", "model", "effortLevel", "modelSettings"):
        s.pop(k, None)
    s.setdefault("enabledPlugins", {})[PLUGIN] = ARMS[arm][0]
    f = WORK / f"settings-{arm}.json"
    f.write_text(json.dumps(s))
    return f


def sandboxed(w, conf, cmd, out, timeout, env=None):
    e = {"HOME": str(Path.home()), "PATH": os.environ["PATH"], "LANG": "C.UTF-8", "TERM": "xterm", **(env or {})}
    p = subprocess.Popen(["bash", str(HERE / "sandbox.sh"), str(w), str(conf), *cmd], stdin=subprocess.DEVNULL,
                         stdout=out, stderr=subprocess.STDOUT, env=e, start_new_session=True)
    try:
        return p.wait(timeout)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL); p.wait()
        return "timeout"


def tests(w, conf, files):
    """{group: [failed tests]} of several groups of test files, at the same time."""
    def one(group):
        kind, paths = files[group]
        cmd = ["node", "--test", "--test-reporter=tap", *paths] if kind == "node" else ["python3", "-m", "unittest", "discover", "-s", os.path.dirname(paths[0]), "-p", os.path.basename(paths[0])]
        f = WORK / f"t-{w.name}-{re.sub(r'[^a-z0-9]', '-', group)}.log"
        with open(f, "w") as out:
            code = sandboxed(w, conf, cmd, out, 300)
        text = f.read_text(errors="replace"); f.unlink()
        failed = re.findall(r"^\s*not ok \d+ - (.*)", text, re.M) + re.findall(r"^(?:FAIL|ERROR): (.*)", text, re.M)
        return group, failed or ([] if code == 0 else [f"exit {code}: {text[-200:]}"])
    with judging, cf.ThreadPoolExecutor(6) as ex:
        out = dict(ex.map(one, files))
        # Some of the repo's tests wait for file events and fail now and then on a busy machine: only what
        # fails again counts.
        for g in [g for g in out if out[g]]:
            again = one(g)[1]
            out[g] = [t for t in out[g] if t in again] or ([again[0]] if again and again[0].startswith("exit") else [])
        return out


def suite(w, touched):
    """The repo's tests. The Python ones of kanban take a minute, so they run only if kanban changed."""
    files = {"node": ("node", sorted(glob.glob("tests/**/*.test.cjs", root_dir=w, recursive=True)))}
    for f in sorted(glob.glob("tests/*/test_*.py", root_dir=w)):
        if "/kanban/" not in f or any("kanban" in t for t in touched):
            files[f] = ("py", [f])
    return files


def judge(w, task, conf):
    """The size of the change and what is wrong with it: its own test suite, then the original one with the
    hidden tests."""
    git(w, "add", "-A")
    diff = git(w, "diff", "--cached", "bench-base")
    lines = defaultdict(int)
    touched = []
    for row in git(w, "diff", "--cached", "--numstat", "--no-renames", "bench-base").splitlines():
        add, rem, f = row.split("\t")
        touched.append(f)
        kind = "test" if f.startswith("tests/") else "docs" if f.endswith(".md") else "code"
        if add != "-":
            lines[f"{kind}_added"] += int(add); lines[f"{kind}_removed"] += int(rem)
    own = tests(w, conf, suite(w, touched))
    git(w, "checkout", "-q", "bench-base", "--", "tests")
    # The original test of sync-mods.sh copies only that file; a solution may have put its Python beside it.
    t = w / "tests/sync-mods/sync.test.cjs"
    line = 'fs.copyFileSync(path.join(ROOT, "sync-mods.sh"), path.join(repo, "sync-mods.sh"));'
    assert line in t.read_text()
    t.write_text(t.read_text().replace(line, line + """
    for (const f of fs.readdirSync(ROOT, { withFileTypes: true })) if (f.isFile()) fs.copyFileSync(path.join(ROOT, f.name), path.join(repo, f.name));
    for (const d of ["scripts", "lib"]) if (fs.existsSync(path.join(ROOT, d))) fs.cpSync(path.join(ROOT, d), path.join(repo, d), { recursive: true });"""))
    hidden = w / "tests/hidden" / TASKS[task]["hidden"]
    hidden.parent.mkdir(exist_ok=True)
    shutil.copy(HERE / "hidden" / TASKS[task]["hidden"], hidden)
    old = {**suite(w, touched), "hidden": ("node", [f"tests/hidden/{hidden.name}"])}
    old["node"] = ("node", [f for f in old["node"][1] if "/hidden/" not in f])
    after = tests(w, conf, old)
    hid = after.pop("hidden")
    flat = lambda d: [f"{g}: {t}" for g, ts in d.items() for t in ts]
    return diff, {**lines, "files": len(touched), "hidden_failed": hid, "own_failed": flat(own), "old_failed": flat(after)}


def limit_of(events, text):
    """When the usage limit that ended a run resets, or None if none did."""
    last = [e["rate_limit_info"] for e in events if e.get("type") == "rate_limit_event"]
    rejected = [i for i in last if i.get("status") == "rejected"]
    if rejected:
        return max(i.get("resetsAt") or 0 for i in rejected) or time.time() + 1800
    if re.search(r"hit your .{0,30}limit|usage limit|limit reached", text, re.I):
        return max([i.get("resetsAt") or 0 for i in last] + [time.time() + 900])
    return None


def hold(until, why):
    global pause_until
    with lock:
        if until + 60 > pause_until:
            pause_until = until + 60
            log(f"PAUSE until {time.strftime('%d %b %H:%M', time.localtime(pause_until))}: {why}")


def key(r):
    return "-".join(str(r[k]) for k in ("task", "model", "effort", "arm", "rep"))


def one(cell):
    for attempt in range(1, 100):
        while (wait := pause_until - time.time()) > 0:
            time.sleep(min(wait, 60))
        w, conf, name = workspace(), settings(cell["arm"]), key(cell)
        raw = WORK / "raw" / f"{name}.jsonl"
        start = time.time()
        with open(raw, "w") as out:
            code = sandboxed(w, conf, ["claude", "-p", TASKS[cell["task"]]["prompt"], "--model", cell["model"], "--effort", cell["effort"],
                             "--output-format", "stream-json", "--verbose", "--include-hook-events", "--permission-mode", "bypassPermissions",
                             "--strict-mcp-config", "--no-session-persistence"], out, TIMEOUT, {"PONYTAIL_DEFAULT_MODE": ARMS[cell["arm"]][1]})
        wall = time.time() - start
        events = []
        for l in raw.read_text(errors="replace").splitlines():
            try: events.append(json.loads(l))
            except ValueError: pass
        res = next((e for e in reversed(events) if e.get("type") == "result"), {})
        for e in events:
            for win, i in (e.get("rate_limit_info", {}).get("unifiedWindows") or {}).items():
                if (i.get("utilization") or 0) >= PAUSE_AT and i.get("resetsAt", 0) > time.time():
                    hold(i["resetsAt"], f"{win} window at {i['utilization']:.0%}")
        if code != "timeout" and (res.get("is_error") or not res):
            text = str(res.get("result")) + raw.read_text(errors="replace")[-600:]
            until = limit_of(events, text)
            shutil.rmtree(w)
            if until:
                hold(until, f"{name} was cut off by a limit")
            else:
                log("ERROR", name, f"attempt {attempt}:", text[:200].replace("\n", " "))
                if attempt % 5 == 0: raise RuntimeError(f"{name} keeps failing")
                time.sleep(60 * attempt)
            continue
        # The arm must be what it says.
        init = next(e for e in events if e.get("subtype") == "init")
        rules = "".join(e.get("stdout") or "" for e in events if e.get("subtype") == "hook_response" and e.get("hook_event") == "SessionStart")
        listed = any("ponytail" in s for s in init["skills"])
        assert (listed, "PONYTAIL MODE ACTIVE — level: full" in rules) == (ARMS[cell["arm"]][0], cell["arm"] == "full"), f"{name}: wrong arm"
        use = defaultdict(int)
        for m in (res.get("modelUsage") or {}).values():      # subagents and helper models too
            for k in ("inputTokens", "outputTokens", "thinkingTokens", "cacheReadInputTokens", "cacheCreationInputTokens"):
                use[k] += m.get(k) or 0
        diff, verdict = judge(w, cell["task"], conf)
        (WORK / "raw" / f"{name}.diff").write_text(diff)
        shutil.rmtree(w)
        r = {**cell, "timeout": code == "timeout", "model_id": init["model"], "version": init["claude_code_version"], "at": int(start),
             "cost": res.get("total_cost_usd"), "seconds": round(wall), "api_seconds": round((res.get("duration_api_ms") or 0) / 1000),
             "turns": res.get("num_turns"), "rules_chars": len(rules), "answer_chars": len(res.get("result") or ""), **use, **verdict}
        with lock, open(RESULTS, "a") as f:
            f.write(json.dumps(r) + "\n")
        bad = r["hidden_failed"] + r["own_failed"] + r["old_failed"]
        log(f"{name}: ${r['cost'] or 0:.2f} {r['seconds']}s {r['turns']} turns", "ok" if not bad else f"FAILED {bad[:3]}"[:200])
        return


def done():
    return [json.loads(l) for l in RESULTS.read_text().splitlines()] if RESULTS.exists() else []


def run(workers, only):
    for d in ("w", "raw"):
        (WORK / d).mkdir(parents=True, exist_ok=True)
    have = {key(r) for r in done()}
    cells = []
    for rep in range(1, REPEATS + 1):        # a whole round before the next, in random order: time of day hits all arms alike
        block = [dict(task=t, model=m, effort=e, arm=a, rep=rep) for t in TASKS for m in MODELS for e in EFFORTS for a in ARMS]
        random.Random(rep).shuffle(block)
        cells += block
    cells = [c for c in cells if key(c) not in have and re.search(only, key(c))]
    log(f"{len(have)} done, {len(cells)} to do")
    with cf.ThreadPoolExecutor(workers) as ex:
        failed = [f for f in cf.as_completed([ex.submit(one, c) for c in cells]) if f.exception()]
    for f in failed: log("GAVE UP", repr(f.exception()))
    log(f"finished: {len(done())} results, {len(failed)} given up")
    sys.exit(bool(failed))


def rejudge(only):
    """Judges runs again from their saved changes, those that failed or those that `only` names: for when a
    hidden test turned out unfair."""
    rows, conf = done(), settings("disabled")
    def again(r):
        if not (re.search(only, key(r)) if only else r["hidden_failed"] or r["own_failed"] or r["old_failed"]): return r
        w = workspace()
        patch = (WORK / "raw" / f"{key(r)}.diff").read_bytes()
        if patch.strip(): subprocess.run(["git", "apply", "--whitespace=nowarn", "-"], cwd=w, input=patch, check=True)
        r = {**r, **judge(w, r["task"], conf)[1]}
        shutil.rmtree(w)
        log(key(r), "fails" if r["hidden_failed"] or r["own_failed"] or r["old_failed"] else "passes")
        return r
    with cf.ThreadPoolExecutor(4) as ex:
        new = list(ex.map(again, rows))
    tmp = RESULTS.with_suffix(".tmp")
    tmp.write_text("".join(json.dumps(r) + "\n" for r in new)); tmp.replace(RESULTS)


def selftest():
    (WORK / "w").mkdir(parents=True, exist_ok=True)
    conf = settings("disabled")
    def check(task):
        out = []
        for solved in (False, True):
            w = workspace()
            if solved:
                commit, paths = TASKS[task]["reference"]
                patch = subprocess.run(["git", "diff", f"{commit}^", commit, "--", *paths], cwd=HERE.parent, capture_output=True, check=True).stdout
                subprocess.run(["git", "apply", "-"], cwd=w, input=patch, check=True)
            v = judge(w, task, conf)[1]
            shutil.rmtree(w)
            ok = not (v["old_failed"] or v["own_failed"]) and bool(v["hidden_failed"]) != solved
            out.append((ok, f"{'ok ' if ok else 'BAD'} {task} {'real change' if solved else 'untouched'}: {json.dumps(v)}"))
        return out
    with cf.ThreadPoolExecutor() as ex:
        rows = [r for rs in ex.map(check, TASKS) for r in rs]
    print(*(t for _, t in rows), sep="\n")
    sys.exit(not all(ok for ok, _ in rows))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["selftest", "run", "rejudge", "report"])
    ap.add_argument("--workers", type=int, default=5)
    ap.add_argument("--only", default="", help="a regular expression on task-model-effort-arm-rep")
    a = ap.parse_args()
    if a.cmd == "run": run(a.workers, a.only)
    elif a.cmd == "selftest": selftest()
    elif a.cmd == "rejudge": rejudge(a.only)
    else:
        from report import report
        report(done())
