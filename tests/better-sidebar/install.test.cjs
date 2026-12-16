// services/better-sidebar/install.sh, run in a sandbox home: the mod copy, the Claude Code hooks,
// and what a second run or an existing settings block does.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox } = require("../support/sandbox.cjs");

const INSTALLER = path.resolve(__dirname, "..", "..", "services", "better-sidebar", "install.sh");

let sb;
beforeEach(() => {
  sb = makeSandbox("better-sidebar");
});
afterEach(() => sb.cleanup());

function install(args = []) {
  return sb.run("sh", [INSTALLER, ...args], {
    HERDR_APP_HOME: path.join(sb.home, ".config", "herdr-app"),
  });
}

const modDir = () => path.join(sb.home, ".config", "herdr-app", "mods", "better-sidebar");
const settingsPath = () => path.join(sb.home, ".claude", "settings.json");
const readSettings = () => JSON.parse(fs.readFileSync(settingsPath(), "utf8"));

function commandsFor(event) {
  return (readSettings().hooks?.[event] ?? []).flatMap((g) => g.hooks.map((h) => h.command));
}

test("copies the mod and sets the SessionStart and SessionEnd hooks", () => {
  const r = install(["--mod-only"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(modDir(), "main.js")));
  assert.ok(fs.existsSync(path.join(modDir(), "offline.py")));
  // --mod-only leaves Claude Code's settings alone.
  assert.ok(!fs.existsSync(settingsPath()));

  const full = install();
  assert.strictEqual(full.status, 0, full.stderr);
  assert.match(full.stdout, /hooks set in/);
  assert.deepStrictEqual(commandsFor("SessionStart"), [
    `python3 -I "$HOME/.config/herdr-app/mods/better-sidebar/offline.py" track start`,
  ]);
  assert.deepStrictEqual(commandsFor("SessionEnd"), [
    `python3 -I "$HOME/.config/herdr-app/mods/better-sidebar/offline.py" track end`,
  ]);
});

test("a second run changes nothing: the hooks are already set", () => {
  assert.strictEqual(install().status, 0);
  const before = fs.readFileSync(settingsPath(), "utf8");
  const again = install();
  assert.strictEqual(again.status, 0, again.stderr);
  assert.match(again.stdout, /hooks already set/);
  assert.strictEqual(fs.readFileSync(settingsPath(), "utf8"), before);
});

test("keeps the settings block of an installed mod.json", () => {
  fs.mkdirSync(modDir(), { recursive: true });
  fs.writeFileSync(
    path.join(modDir(), "mod.json"),
    JSON.stringify({ place: "none", settings: { width: 42, hidden: ["x"] } }),
  );
  const r = install(["--mod-only"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /settings kept/);
  const mod = JSON.parse(fs.readFileSync(path.join(modDir(), "mod.json"), "utf8"));
  assert.deepStrictEqual(mod.settings, { width: 42, hidden: ["x"] });
});

test("replaces an old offline.py hook (idle-agent-manager's) and backs up settings", () => {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  const old = {
    hooks: {
      SessionStart: [{ hooks: [{ type: "command", command: 'python3 "/old/idle/offline.py" track start' }] }],
      SessionEnd: [{ hooks: [{ type: "command", command: 'python3 "/old/idle/offline.py" track end' }] }],
    },
    model: "keep-me",
  };
  fs.writeFileSync(settingsPath(), JSON.stringify(old));
  const r = install();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(settingsPath() + ".bak-better-sidebar"), "backup written");
  assert.deepStrictEqual(commandsFor("SessionStart"), [
    `python3 -I "$HOME/.config/herdr-app/mods/better-sidebar/offline.py" track start`,
  ]);
  assert.strictEqual(readSettings().model, "keep-me", "unrelated settings kept");
});
