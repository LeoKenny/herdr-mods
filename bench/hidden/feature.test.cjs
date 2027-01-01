const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox } = require("../support/sandbox.cjs");

let box, repo, home, installed;
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const inRepo = (mod) => write(path.join(repo, "mods/a/mod.json"), typeof mod === "string" ? mod : JSON.stringify(mod));
const install = (mod) => write(installed, typeof mod === "string" ? mod : JSON.stringify(mod));
const raw = () => fs.readFileSync(installed, "utf8");
const sync = (args = [], env = {}) => {
  const r = box.run("bash", [path.join(repo, "sync-mods.sh"), "--home", home, ...args], env);
  assert.strictEqual(r.status, 0, r.stderr);
  return r;
};
const line = (out) => out.split("\n").filter((l) => /mod\.json/.test(l) && /\ba\b/.test(l));

beforeEach(() => {
  box = makeSandbox("hidden-sync");
  repo = path.join(box.root, "repo"); home = path.join(box.root, "app"); installed = path.join(home, "mods/a/mod.json");
  fs.mkdirSync(repo);
  // With the files beside it: a solution may put its Python in one of its own.
  for (const f of fs.readdirSync(".", { withFileTypes: true })) if (f.isFile()) fs.copyFileSync(f.name, path.join(repo, f.name));
  for (const d of ["scripts", "lib"]) if (fs.existsSync(d)) fs.cpSync(d, path.join(repo, d), { recursive: true });
  write(path.join(repo, "mods/a/main.js"), "old");
});
afterEach(() => box.cleanup());

test("settings are kept whole, the rest comes from the repo", () => {
  inRepo({ version: "2", title: "Á", settings: { auto: true, other: 1 } });
  install({ version: "1", gone: 1, settings: { auto: false } });
  fs.chmodSync(installed, 0o640);
  assert.ok(line(sync().stdout).length >= 1, "a line names the mod and mod.json");
  assert.deepStrictEqual(JSON.parse(raw()), { version: "2", title: "Á", settings: { auto: false } });
  assert.strictEqual(fs.statSync(installed).mode & 0o777, 0o640, "permissions");
  assert.deepStrictEqual(fs.readdirSync(path.dirname(installed)).sort(), ["main.js", "mod.json"], "no temporary file");
});
test("a dry run says it and writes nothing", () => {
  inRepo({ version: "2" }); install({ version: "1", settings: { auto: false } });
  const before = raw();
  assert.ok(line(sync(["--dry-run"]).stdout).length >= 1);
  assert.strictEqual(raw(), before);
});
test("the same data in another layout is left alone", () => {
  inRepo({ version: "2", title: "x" }); install('{ "settings": {"b": 1},\n "title": "x", "version": "2" }');
  const before = raw();
  assert.strictEqual(line(sync().stdout).length, 0);
  assert.strictEqual(raw(), before);
});
test("nothing to keep is a plain copy", () => {
  inRepo({ version: "3" });
  for (const t of ['{"settings": {}}', '{"settings": ', '["settings"]', '{"title": "settings"}']) {
    install(t); sync();
    assert.strictEqual(raw(), '{"version":"3"}', t);
  }
});
test("a repo mod.json that isn't JSON leaves the installed one", () => {
  inRepo("{"); install({ settings: { x: 1 } });
  const before = raw();
  const r = sync();
  assert.match(r.stderr, /\ba\b/);
  assert.strictEqual(raw(), before);
});

function noPython() {
  const bin = path.join(box.root, "no-python");
  fs.mkdirSync(bin);
  // Every tool of the system but Python (and sleep, which a test replaces): a solution may use any of them.
  for (const dir of ["/usr/bin", "/bin"]) for (const tool of fs.readdirSync(dir))
    if (!/^(python|pypy|sleep$)/.test(tool) && !fs.existsSync(path.join(bin, tool))) try { fs.symlinkSync(path.join(dir, tool), path.join(bin, tool)); } catch {}
  inRepo({ version: "3" }); install({ settings: { x: 1 } });
  return bin;
}
test("without python3 the mod.json stays, the rest syncs, and it is said", () => {
  const bin = noPython();
  const r = sync([], { PATH: bin });
  assert.match(r.stderr, /python3/); assert.match(r.stderr, /\ba\b/);
  assert.deepStrictEqual(JSON.parse(raw()), { settings: { x: 1 } });
  assert.strictEqual(fs.readFileSync(path.join(home, "mods/a/main.js"), "utf8"), "old");
});
test("--watch says it once", () => {
  const bin = noPython(), rounds = path.join(box.root, "rounds");
  fs.writeFileSync(path.join(bin, "sleep"), `#!/bin/bash
echo >> "${rounds}"
mapfile -t n < "${rounds}"
[ "\${#n[@]}" -ge 3 ] && kill -TERM $PPID
exit 0
`, { mode: 0o755 });
  assert.strictEqual(sync(["--watch"], { PATH: bin }).stderr.match(/python3/g).length, 1);
});
