// mods/git is JeHwanYoo/herdr-git-mods v0.4.0 (MIT) with one local change. These tests check the
// vendored source in services/git/upstream: the patch reproduces our main.js, the manifest matches,
// and (where bun and the dependencies are installed) the build check and the upstream tests pass.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { have } = require("../support/sandbox.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const UP = path.join(ROOT, "services", "git", "upstream");
const MOD = path.join(ROOT, "mods", "git");

test("the local patch turns upstream's v0.4.0 main.js into ours, byte for byte", { skip: !have("patch") }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mods-git-"));
  try {
    const work = path.join(tmp, "main.js");
    fs.copyFileSync(path.join(UP, "mods", "git", "main.js"), work);
    const r = spawnSync("patch", ["-s", work, path.join(ROOT, "services", "git", "local-changes.patch")], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(fs.readFileSync(work).equals(fs.readFileSync(path.join(MOD, "main.js"))));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("mod.json is upstream's", () => {
  assert.ok(fs.readFileSync(path.join(MOD, "mod.json")).equals(fs.readFileSync(path.join(UP, "mods", "git", "mod.json"))));
});

test("the git mod is MIT, from Je-hwan Yoo", () => {
  assert.match(fs.readFileSync(path.join(UP, "LICENSE"), "utf8"), /^MIT License\n\nCopyright \(c\) 2026 Je-hwan Yoo/);
});

const haveDeps = fs.existsSync(path.join(UP, "node_modules"));

test("bun's build check passes: the committed mods/git/main.js is up to date with the source", { skip: !have("bun") || !haveDeps }, () => {
  const r = spawnSync("bun", ["run", "build:check"], { cwd: UP, encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

test("upstream's own bun tests pass", { skip: !have("bun") || !haveDeps, timeout: 300000 }, () => {
  const r = spawnSync("bun", ["test"], { cwd: UP, encoding: "utf8", timeout: 280000 });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});
