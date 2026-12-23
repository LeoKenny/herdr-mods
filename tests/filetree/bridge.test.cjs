// bridge.ts, the Claude Code hook: what it writes for a prompt and for Bash commands. Needs bun.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { have } = require("../support/sandbox.cjs");

const BRIDGE = path.resolve(__dirname, "..", "..", "mods", "filetree", "bridge.ts");
const opts = { skip: !have("bun") && "no bun" };

function hooks(fn) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-")));
  const log = path.join(home, ".local/state/herdr-filetree/activity.jsonl");
  const send = (cwd, input) => {
    fs.rmSync(log, { force: true });
    spawnSync("bun", [BRIDGE], { env: { ...process.env, HOME: home }, input: JSON.stringify({ cwd, tool_use_id: "x", ...input }), encoding: "utf8" });
    return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  };
  const bash = (cwd, command, stdout = "") => send(cwd, { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout } });
  try { fn({ home, log, send, bash }); } finally { fs.rmSync(home, { recursive: true, force: true }); }
}
const reads = (events) => events.filter((e) => e.kind === "read").flatMap((e) => e.paths.map((p) => path.basename(p)));

test("only files that exist count as read by a Bash command", opts, () => hooks(({ home, bash }) => {
  fs.writeFileSync(path.join(home, "f.ts"), "hi\n");
  assert.deepEqual(reads(bash(home, "find . -type f -name '*.ts'", "./f.ts\n")), [path.basename(home), "f.ts"]);
  assert.deepEqual(reads(bash(home, "cat f.ts | head -n 20")), ["f.ts"]);
  assert.deepEqual(reads(bash(home, "grep -n hi f.ts", "1:hi\n")), ["f.ts"]);
  assert.deepEqual(reads(bash(home, "cat > gone.txt <<EOF\nfind the bug\nEOF")), []);
}));

test("a mention may be quoted, and may hold another @", opts, () => hooks(({ send }) => {
  const [e] = send("/w", { hook_event_name: "UserPromptSubmit", prompt: 'see @"src/my file.ts", @packages/@scope/x.ts and (mail a@b.c) @a.ts.' });
  assert.deepEqual(e.paths, ["/w/src/my file.ts", "/w/packages/@scope/x.ts", "/w/a.ts"]);
}));

test("a commit is reported from the repo it was made in, with names as they are", opts, () => hooks(({ home, bash }) => {
  const git = (dir, ...args) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const made = {};
  for (const [name, file] of [["here", "one.txt"], ["other", "ação x.txt"]]) {
    const dir = path.join(home, name);
    fs.mkdirSync(dir);
    git(dir, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(dir, file), name);
    git(dir, "add", ".");
    made[name] = git(dir, "commit", "-m", name);
  }
  const here = path.join(home, "here"), other = path.join(home, "other");
  const commit = (cwd, command, stdout) => bash(cwd, command, stdout).find((e) => e.kind === "git");
  for (const command of ["git -C ../other commit -m x", "cd ../other && git commit -m x"]) {
    const e = commit(here, command, made.other);
    assert.match(e.detail, / other$/, command);
    assert.deepEqual(e.paths, [path.join(other, "ação x.txt")]);
  }
  // The folder after the `cd`: the relative path no longer leads there.
  assert.match(commit(other, "cd ../here/../other && git commit -m x", made.other).detail, / other$/);
  assert.match(commit(here, "git commit -m x", made.here).detail, / here$/);
}));

test("the log is cut by size too, and keeps the newest", opts, () => hooks(({ home, log }) => {
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, `${JSON.stringify({ kind: "read", paths: ["x".repeat(3000)] })}\n`.repeat(300));
  spawnSync("bun", [BRIDGE], { env: { ...process.env, HOME: home }, input: JSON.stringify({ cwd: "/w", hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: "/w/last" }, tool_response: {} }) });
  assert.ok(fs.statSync(log).size < 200 * 1024);
  assert.match(fs.readFileSync(log, "utf8").trim().split("\n").at(-1), /\/w\/last/);
}));
