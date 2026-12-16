// services/claude-scheduler/install.sh in a sandbox: the mod copy, and the service install.
// systemctl is a fake that logs its calls, so the real claude-scheduler.service is never touched.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox, have } = require("../support/sandbox.cjs");

const INSTALLER = path.resolve(__dirname, "..", "..", "services", "claude-scheduler", "install.sh");
const MOD = path.resolve(__dirname, "..", "..", "mods", "claude-scheduler");

let sb;
beforeEach(() => {
  sb = makeSandbox("claude-scheduler");
  sb.fake("systemctl", 'echo "systemctl $*" >> "$SANDBOX_LOG"; exit 0');
});
afterEach(() => sb.cleanup());

const appHome = () => path.join(sb.home, ".config", "herdr-app");
const runInstaller = (args = []) => sb.run("sh", [INSTALLER, ...args], { HERDR_APP_HOME: appHome() });

test("--mod-only copies the three mod files and leaves systemd alone", { skip: !have("python3") }, () => {
  const r = runInstaller(["--mod-only"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const dst = path.join(appHome(), "mods", "claude-scheduler");
  for (const f of ["main.js", "mod.json", "claude_scheduler.py"]) {
    assert.ok(fs.existsSync(path.join(dst, f)), `${f} copied`);
    assert.ok(fs.readFileSync(path.join(dst, f)).equals(fs.readFileSync(path.join(MOD, f))), `${f} is the repo's`);
  }
  assert.deepStrictEqual(sb.calls(), []);
  assert.match(r.stdout, /ctrl-shift-s/, "prints the keys.json line");
});

test("the full install writes the unit, reloads, enables and restarts the service", { skip: !have("python3") }, () => {
  const r = runInstaller();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /installed .* and started claude-scheduler\.service/);
  assert.deepStrictEqual(sb.calls(), [
    "systemctl --user daemon-reload",
    "systemctl --user enable claude-scheduler.service",
    "systemctl --user restart claude-scheduler.service",
  ]);
  const unit = path.join(sb.home, ".config", "systemd", "user", "claude-scheduler.service");
  const text = fs.readFileSync(unit, "utf8");
  assert.match(text, /ExecStart=.* run$/m, "the unit runs the service loop");
  assert.ok(fs.existsSync(path.join(sb.home, ".local", "share", "claude-scheduler", "claude_scheduler.py")));
});

test("a failing systemctl stops the install with an error", { skip: !have("python3") }, () => {
  fs.rmSync(path.join(sb.bin, "systemctl"));
  sb.fake("systemctl", "exit 1");
  const r = runInstaller();
  assert.notStrictEqual(r.status, 0);
});
