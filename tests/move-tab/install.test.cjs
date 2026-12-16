// services/move-tab/install.sh: copies herdr-move-tab into ~/.local/bin, executable, and it runs.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox, have } = require("../support/sandbox.cjs");

const INSTALLER = path.resolve(__dirname, "..", "..", "services", "move-tab", "install.sh");

let sb;
beforeEach(() => (sb = makeSandbox("move-tab")));
afterEach(() => sb.cleanup());

test("installs herdr-move-tab into ~/.local/bin as an executable that runs", { skip: !have("python3") }, () => {
  const r = sb.run("sh", [INSTALLER]);
  assert.strictEqual(r.status, 0, r.stderr);
  const bin = path.join(sb.home, ".local", "bin", "herdr-move-tab");
  assert.match(r.stdout, /installed .*herdr-move-tab/);
  assert.ok(fs.statSync(bin).mode & 0o100, "owner-executable");
  const help = sb.run(bin, ["--help"]);
  assert.strictEqual(help.status, 0, help.stderr);
  assert.match(help.stdout, /usage: herdr-move-tab/);
});

test("a second run replaces the copy and still succeeds", () => {
  assert.strictEqual(sb.run("sh", [INSTALLER]).status, 0);
  const again = sb.run("sh", [INSTALLER]);
  assert.strictEqual(again.status, 0, again.stderr);
});
