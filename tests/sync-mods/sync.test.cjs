// sync-mods.sh into a temporary home: what it copies, deletes and leaves alone, and which mods that
// the repo no longer has it lists.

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
    write(repo, "mods/a/mod.json", "{}");
    write(repo, "mods/herdr-nvim-header/mod.json", "{}");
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

const HEADING = /the repo no longer has these mods/g;

test("sync-mods.sh lists the installed mods the repo no longer has", { skip: (!have("rsync") || !have("git")) && "no rsync or git" }, () => {
  const box = makeSandbox("sync-removed");
  try {
    const repo = path.join(box.root, "repo");
    const home = path.join(box.root, "app");
    const write = (base, file, text = "{}") => {
      fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
      fs.writeFileSync(path.join(base, file), text);
    };
    const git = (...args) => {
      const r = box.run("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args]);
      assert.strictEqual(r.status, 0, r.stderr);
    };
    const sync = (...args) => {
      const r = box.run("bash", [path.join(repo, "sync-mods.sh"), "--home", home, ...args]);
      assert.strictEqual(r.status, 0, r.stderr);
      assert.strictEqual(r.stderr, "");
      return r.stdout;
    };
    const installed = (name) => path.join(home, "mods", name);
    const listed = (out) => out.split("\n").filter((l) => l.startsWith(`  ${home}/`)).map((l) => path.basename(l));

    fs.mkdirSync(repo);
    fs.copyFileSync(path.join(ROOT, "sync-mods.sh"), path.join(repo, "sync-mods.sh"));
    for (const name of ["kept", "removed", "before"]) write(repo, `mods/${name}/mod.json`);
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "mods");
    assert.deepStrictEqual(listed(sync()), []);

    git("rm", "-qr", "mods/removed");
    git("mv", "mods/before", "mods/after");
    git("commit", "-qm", "remove one, rename one");
    write(repo, "mods/removed/__pycache__/x.pyc"); // ignored files keep the folder in the repo
    write(home, "mods/shipped/mod.json"); // never in the repo

    const gone = ["before", "removed"];
    assert.deepStrictEqual(listed(sync("--dry-run")), gone);
    assert.deepStrictEqual(listed(sync()), gone);
    for (const name of [...gone, "shipped"]) assert.ok(fs.existsSync(path.join(installed(name), "mod.json")), `${name} stays`);

    // --watch, with a fake sleep that counts the rounds, changes the list and then stops the script.
    const rounds = path.join(box.root, "rounds");
    box.fake("sleep", `echo >> "${rounds}"
n=$(wc -l < "${rounds}")
[ "$n" -eq 3 ] && /bin/rm -r "${installed("before")}"
[ "$n" -ge 6 ] && kill -TERM $PPID
exit 0`);
    const out = sync("--watch");
    assert.strictEqual(out.match(HEADING).length, 2, out);
    assert.deepStrictEqual(listed(out), ["before", "removed", "removed"]);

    // No git program, then no repository: the sync works, and there is no list.
    box.fake("git", "exit 127");
    assert.doesNotMatch(sync(), HEADING);
    fs.rmSync(path.join(box.bin, "git"));
    fs.rmSync(path.join(repo, ".git"), { recursive: true });
    assert.doesNotMatch(sync(), HEADING);
  } finally {
    box.cleanup();
  }
});
