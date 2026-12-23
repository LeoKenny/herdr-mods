// services/kanban/install.sh: copies the kanban command into ~/.local/bin, and it runs.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox, have } = require("../support/sandbox.cjs");

const INSTALLER = path.resolve(__dirname, "..", "..", "services", "kanban", "install.sh");
const skip = !have("python3");

let sb;
beforeEach(() => (sb = makeSandbox("kanban")));
afterEach(() => sb.cleanup());

test("installs kanban as an executable that runs, and again over itself", { skip }, () => {
  for (let i = 0; i < 2; i++) {
    const r = sb.run("sh", [INSTALLER]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /installed .*kanban/);
  }
  const bin = path.join(sb.home, ".local", "bin", "kanban");
  assert.ok(fs.statSync(bin).mode & 0o100, "owner-executable");
  const help = sb.run(bin, ["--help"]);
  assert.strictEqual(help.status, 0, help.stderr);
  assert.match(help.stdout, /kanban step add TEXT/);
});

test("installs the /idea skill, and again over an older one", { skip }, () => {
  const file = path.join(sb.home, ".claude", "skills", "idea", "SKILL.md");
  assert.strictEqual(sb.run("sh", [INSTALLER]).status, 0);
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^---\nname: idea\n[^]*\ncontext: fork\n[^]*\nbackground: true\n/);
  const head = text.split("\n---\n")[0];
  assert.doesNotMatch(head, /: [^"'\n].* #/, "YAML reads the rest of the line as a comment");
  fs.writeFileSync(file, "an older one: kanban idea");
  assert.strictEqual(sb.run("sh", [INSTALLER]).status, 0);
  assert.strictEqual(fs.readFileSync(file, "utf8"), text);
});

test("does not overwrite another skill called idea, and changes nothing then", { skip }, () => {
  const folder = path.join(sb.home, ".claude", "skills", "idea");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "SKILL.md"), "another skill");
  const r = sb.run("sh", [INSTALLER]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /another skill/);
  assert.strictEqual(fs.readFileSync(path.join(folder, "SKILL.md"), "utf8"), "another skill");
  assert.ok(!fs.existsSync(path.join(sb.home, ".local", "bin", "kanban")));
});

const EVENTS = ["Notification", "PostToolUse", "PostToolUseFailure", "PreToolUse", "SessionStart", "Stop", "StopFailure", "UserPromptSubmit"];
const settingsFile = () => path.join(sb.home, ".claude", "settings.json");
const readSettings = () => JSON.parse(fs.readFileSync(settingsFile(), "utf8"));

test("adds the hook once and leaves the other settings as they are", { skip }, () => {
  const other = { hooks: [{ type: "command", command: "other track start", timeout: 10 }] };
  const before = { model: "opus", hooks: { SessionStart: [other], SessionEnd: [other] }, note: "é" };
  fs.mkdirSync(path.dirname(settingsFile()));
  fs.writeFileSync(settingsFile(), JSON.stringify(before), { mode: 0o600 });
  assert.match(sb.run("sh", [INSTALLER]).stdout, /hook added/);
  const once = fs.readFileSync(settingsFile(), "utf8");
  assert.match(sb.run("sh", [INSTALLER]).stdout, /hook already there/);
  assert.strictEqual(fs.readFileSync(settingsFile(), "utf8"), once);

  const { hooks, ...rest } = readSettings();
  assert.deepStrictEqual(rest, { model: "opus", note: "é" });
  assert.deepStrictEqual(hooks.SessionEnd, [other]);
  assert.deepStrictEqual(hooks.SessionStart[0], other);
  assert.deepStrictEqual(Object.keys(hooks).filter((e) => e !== "SessionEnd").sort(), EVENTS);
  assert.strictEqual(fs.statSync(settingsFile()).mode & 0o777, 0o600);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(`${settingsFile()}.bak-kanban`, "utf8")), before);
});

test("an older hook gets the starts of sessions too, and a group with other hooks in it stays", { skip }, () => {
  sb.run("sh", [INSTALLER]);
  const settings = readSettings();
  const [group] = settings.hooks.SessionStart;
  assert.strictEqual(group.matcher, "startup|resume|clear");
  group.matcher = "clear";
  fs.writeFileSync(settingsFile(), JSON.stringify(settings));
  assert.match(sb.run("sh", [INSTALLER]).stdout, /hook added/);
  assert.deepStrictEqual(readSettings().hooks.SessionStart, [{ ...group, matcher: "startup|resume|clear" }]);
  assert.match(sb.run("sh", [INSTALLER]).stdout, /hook already there/);

  const shared = { matcher: "clear", hooks: [...group.hooks, { type: "command", command: "other" }] };
  settings.hooks.SessionStart = [shared];
  fs.writeFileSync(settingsFile(), JSON.stringify(settings));
  assert.match(sb.run("sh", [INSTALLER]).stdout, /hook already there/);
  assert.deepStrictEqual(readSettings().hooks.SessionStart, [shared]);
});

test("makes the settings when there are none, with a hook that runs and says nothing", { skip }, () => {
  assert.strictEqual(sb.run("sh", [INSTALLER]).status, 0);
  const { command } = readSettings().hooks.Stop[0].hooks[0];
  const r = sb.run("sh", ["-c", command], {}, { input: '{"hook_event_name": "Stop", "session_id": "s"}' });
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
});

test("leaves settings it can't read alone, and says so", { skip }, () => {
  fs.mkdirSync(path.dirname(settingsFile()));
  for (const text of ["{ not json", "[]", '{"hooks": []}']) {
    fs.writeFileSync(settingsFile(), text);
    const r = sb.run("sh", [INSTALLER]);
    assert.strictEqual(r.status, 1, text);
    assert.match(r.stderr, /left as it is/);
    assert.strictEqual(fs.readFileSync(settingsFile(), "utf8"), text);
  }
});

test("does not overwrite another program called kanban", { skip }, () => {
  const bin = path.join(sb.home, ".local", "bin", "kanban");
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, "#!/bin/sh\necho other\n");
  const r = sb.run("sh", [INSTALLER]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /another program/);
  assert.match(fs.readFileSync(bin, "utf8"), /echo other/);
});
