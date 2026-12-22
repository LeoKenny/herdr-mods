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
  assert.match(help.stdout, /kanban review RESULT/);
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
