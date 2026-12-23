// sync-mods.sh into a temporary home: what it copies, deletes and leaves alone.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox, have } = require("../support/sandbox.cjs");

const ROOT = path.resolve(__dirname, "..", "..");

test("sync-mods.sh", { skip: !have("rsync") && "no rsync" }, () => {
  const box = makeSandbox("sync");
  try {
    // A copy of the script with two small mods, so the test doesn't copy them all.
    const repo = path.join(box.root, "repo");
    const write = (base, file, text) => {
      fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
      fs.writeFileSync(path.join(base, file), text);
    };
    fs.mkdirSync(repo);
    fs.copyFileSync(path.join(ROOT, "sync-mods.sh"), path.join(repo, "sync-mods.sh"));
    write(repo, "mods/a/main.js", "1");
    write(repo, "mods/a/__pycache__/x.pyc", "repo");
    write(repo, "mods/herdr-nvim-header/pane-base.js", "repo");
    const home = path.join(box.root, "app");
    const sync = (...args) => {
      const r = box.run("bash", [path.join(repo, "sync-mods.sh"), "--home", home, ...args]);
      assert.strictEqual(r.status, 0, r.stderr);
    };
    const read = (file) => fs.readFileSync(path.join(home, "mods", file), "utf8");

    sync("--dry-run");
    assert.ok(!fs.existsSync(home), "a dry run makes nothing");

    sync();
    assert.strictEqual(read("a/main.js"), "1");
    assert.ok(!fs.existsSync(path.join(home, "mods/a/__pycache__")));
    assert.strictEqual(read("herdr-nvim-header/pane-base.js"), "repo", "a home without one gets the repo's");

    write(home, "mods/herdr-nvim-header/pane-base.js", "this Herdr's");
    write(home, "mods/a/__pycache__/x.pyc", "home");
    write(home, "mods/a/old.js", "");
    write(home, "mods/mine/main.js", "");
    sync();
    assert.strictEqual(read("herdr-nvim-header/pane-base.js"), "this Herdr's");
    assert.strictEqual(read("a/__pycache__/x.pyc"), "home");
    assert.ok(!fs.existsSync(path.join(home, "mods/a/old.js")), "what the repo no longer has goes");
    assert.ok(fs.existsSync(path.join(home, "mods/mine/main.js")), "a mod of the home's own stays");
  } finally {
    box.cleanup();
  }
});
