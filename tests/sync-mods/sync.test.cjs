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

const KEPT = /installed settings kept/g;

test("sync-mods.sh keeps the settings of an installed mod.json", { skip: (!have("rsync") || !have("python3")) && "no rsync or python3" }, () => {
  const box = makeSandbox("sync-settings");
  try {
    const repo = path.join(box.root, "repo");
    const home = path.join(box.root, "app");
    const write = (base, file, text) => {
      fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
      fs.writeFileSync(path.join(base, file), text);
    };
    const inRepo = (mod) => write(repo, "mods/a/mod.json", JSON.stringify(mod));
    const installed = path.join(home, "mods/a/mod.json");
    const install = (text) => write(home, "mods/a/mod.json", text);
    const read = () => JSON.parse(fs.readFileSync(installed, "utf8"));
    const sync = (args = [], env = {}) => {
      const r = box.run("bash", [path.join(repo, "sync-mods.sh"), "--home", home, ...args], env);
      assert.strictEqual(r.status, 0, r.stderr);
      return r;
    };

    fs.mkdirSync(repo);
    fs.copyFileSync(path.join(ROOT, "sync-mods.sh"), path.join(repo, "sync-mods.sh"));
    inRepo({ version: "1" });
    sync();
    install(JSON.stringify({ version: "1", settings: { auto_restore: false } }));
    fs.chmodSync(installed, 0o640);

    inRepo({ version: "2", title: "Á", settings: { auto_restore: true, other: 1 } });
    const before = fs.readFileSync(installed, "utf8");
    assert.match(sync(["--dry-run"]).stdout, /  a: \S+ mod\.json \(installed settings kept\)/);
    assert.strictEqual(fs.readFileSync(installed, "utf8"), before, "a dry run writes nothing");

    assert.strictEqual(sync().stdout.match(KEPT).length, 1);
    assert.deepStrictEqual(read(), { version: "2", title: "Á", settings: { auto_restore: false } });
    assert.strictEqual(fs.statSync(installed).mode & 0o777, 0o640);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(installed)), ["mod.json"], "no temporary file is left");

    // The same data in another layout is not rewritten.
    install(JSON.stringify({ settings: { auto_restore: false }, title: "Á", version: "2" }));
    const same = fs.readFileSync(installed, "utf8");
    assert.doesNotMatch(sync().stdout, /mod\.json/);
    assert.strictEqual(fs.readFileSync(installed, "utf8"), same);

    // A repo mod.json that isn't JSON leaves the installed one and its settings.
    write(repo, "mods/a/mod.json", "{");
    assert.match(sync().stderr, /a: mod\.json left as it is/);
    assert.strictEqual(fs.readFileSync(installed, "utf8"), same);

    // Nothing to keep: the repo's file, byte for byte.
    inRepo({ version: "3" });
    for (const text of ['{"settings": {}}', '{"settings": ', '["settings"]', '{"title": "settings"}']) {
      install(text);
      assert.doesNotMatch(sync().stdout, KEPT);
      assert.strictEqual(fs.readFileSync(installed, "utf8"), '{"version":"3"}', text);
    }

    // Without python3: a PATH with only what else the script uses.
    const bin = path.join(box.root, "no-python");
    fs.mkdirSync(bin);
    for (const tool of ["bash", "rsync", "grep", "sed", "dirname", "basename", "mkdir", "date"]) {
      const found = box.run("sh", ["-c", `command -v ${tool}`]).stdout.trim();
      fs.symlinkSync(found, path.join(bin, tool));
    }
    install('{"settings": {"x": 1}}');
    write(repo, "mods/a/main.js", "new");
    const r = sync([], { PATH: bin });
    assert.match(r.stderr, /python3 is missing[^\n]*\n  a\n/);
    assert.deepStrictEqual(read(), { settings: { x: 1 } });
    assert.strictEqual(fs.readFileSync(path.join(home, "mods/a/main.js"), "utf8"), "new", "the rest still syncs");

    // --watch says it once, not every round.
    const rounds = path.join(box.root, "rounds");
    fs.writeFileSync(path.join(bin, "sleep"), `#!/bin/bash
echo >> "${rounds}"
mapfile -t n < "${rounds}"
[ "\${#n[@]}" -ge 3 ] && kill -TERM $PPID
exit 0
`, { mode: 0o755 });
    assert.strictEqual(sync(["--watch"], { PATH: bin }).stderr.match(/python3 is missing/g).length, 1);
  } finally {
    box.cleanup();
  }
});
