// herdr-nvim's local patch: upstream plus the patch is the mod and the Lua, and for remote spaces,
// what the preview, the tree's model and the install card do for a tab on another machine.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { load, mod } = require("../support/load.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const SERVICE = path.join(ROOT, "services", "herdr-nvim");
const bare = (id) => (id?.includes("/") ? id.slice(id.indexOf("/") + 1) : id);
const machineOf = (id) => (id?.includes("/") ? id.slice(0, id.indexOf("/")) : null);

// What the patch changes, in a copy of upstream with it applied as someone would, at its root.
function withPatchedUpstream(check) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "nvim-patch-"));
  try {
    for (const dir of [path.join("herdr-app", "mods"), "lua"])
      fs.cpSync(path.join(SERVICE, "upstream", dir), path.join(work, dir), { recursive: true });
    const r = spawnSync("patch", ["-p1", "-s", "-i", path.join(SERVICE, "local-changes.patch")], { cwd: work, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    check(work);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

test("the mods are upstream's with local-changes.patch applied, file by file", () => {
  withPatchedUpstream((work) => {
    for (const m of ["herdr-nvim", "herdr-nvim-header"])
      for (const f of fs.readdirSync(path.join(work, "herdr-app", "mods", m)))
        assert.ok(fs.readFileSync(path.join(work, "herdr-app", "mods", m, f)).equals(fs.readFileSync(path.join(ROOT, "mods", m, f))), `${m}/${f}`);
  });
});

test("services/herdr-nvim/app is upstream's patched Lua, and its plugin and Neovim installer", () => {
  const same = (ours, theirs) => {
    const a = path.join(SERVICE, "app", ours);
    if (!fs.statSync(a).isDirectory()) return assert.ok(fs.readFileSync(a).equals(fs.readFileSync(theirs)), ours);
    assert.deepEqual(fs.readdirSync(a).sort(), fs.readdirSync(theirs).sort(), ours);
    for (const f of fs.readdirSync(a)) same(path.join(ours, f), path.join(theirs, f));
  };
  const upstream = path.join(SERVICE, "upstream");
  withPatchedUpstream((work) => same("lua", path.join(work, "lua")));
  same("plugin", path.join(upstream, "plugin"));
  same("bin/install-nvim.sh", path.join(upstream, "herdr-app", "install-nvim.sh"));
});

// The preview of `file`, its spawned loop run until `rounds` waits of 2 s went by.
async function preview({ tab, panes, exec, readTextFile, rounds = 1 }) {
  const shared = {}, calls = [];
  const { Preview } = load(mod("herdr-nvim", "preview.js"), ["Preview"], {
    bare, machineOf, panes: () => panes, shared: (k) => shared[k], setShared: (k, v) => (shared[k] = v),
    exec: async (cmd, args, opts) => (calls.push([cmd, ...args]), exec(cmd, args, opts)),
    readTextFile, watchFolder: () => new Promise(() => {}), appHome: () => "/h",
    fs: { readFile: async () => "local" },
  });
  let loop, view;
  const cx = { notify() {}, spawn: (fn) => (loop = fn), sleep: async () => { if (rounds-- <= 0) view.close(); } };
  view = new Preview({ preview: "/w/a.md", tab }, cx);
  await loop(cx);
  return { view, shared, calls };
}
const pane = (tab) => ({ terminal: null, mod: "herdr-nvim", tab });

test("a preview given its tab without the machine finds it in its pane, and reads there", async () => {
  const reads = [];
  const { view, shared } = await preview({
    tab: "t1", panes: [pane("duat/t1")],
    exec: async () => ({ code: 0, stdout: "5" }),
    readTextFile: async (file, { on }) => (reads.push([file, on]), "remote"),
  });
  assert.deepEqual(reads[0], ["/w/a.md", "duat"]);
  assert.equal(view.shown.text, "remote");
  assert.deepEqual(Object.keys(shared["herdr-nvim.previews"]), ["duat/t1"]);
});

test("a remote file saved while it was read is read again", async () => {
  let content = "old";
  const { view } = await preview({
    tab: "duat/t1", panes: [pane("duat/t1")], rounds: 2,
    exec: async (_c, args) => ({ code: 0, stdout: args.includes("%s") ? "3" : content }),
    readTextFile: async () => { const was = content; content = "new"; return was; },
  });
  assert.equal(view.shown.text, "new");
});

test("a remote file over what can be read says it is too big", async () => {
  const { view } = await preview({
    tab: "duat/t1", panes: [pane("duat/t1")],
    exec: async () => ({ code: 0, stdout: String(1536 * 1024) }),
    readTextFile: async () => assert.fail("not read"),
  });
  assert.match(view.shown.error, /Too big to preview \(1\.5 MB\)/);
});

test("a listing that comes after a switch to the same path on another machine is dropped", async () => {
  const answers = [];
  const { TreeModel } = load(mod("herdr-nvim", "tree-model.js"), ["TreeModel"], {
    listFolder: (_f, machine) => new Promise((r) => answers.push(() => r({ entries: [{ name: machine ?? "here", dir: false }], ignored: new Set() }))),
    gitMarks: async () => ({}),
  });
  const m = new TreeModel();
  m.reset("/home/k", "duat");
  const late = m.load("/home/k");
  m.reset("/home/k", null);
  const now = m.load("/home/k");
  answers[1]();
  assert.equal(await now, true);
  answers[0]();
  assert.equal(await late, false);
  assert.deepEqual(m.entries.get("/home/k"), [{ name: "here", dir: false }]);
});

test("Install Neovim runs the helper of the machine that lacks it", () => {
  const lib = load(mod("herdr-nvim", "lib.js"), ["binArgv"], { appHome: () => "/h" });
  const ran = [];
  let card;
  const { Card } = load(mod("herdr-nvim", "card.js"), ["Card"], {
    binArgv: lib.binArgv, props: () => ({ card }), closeOverlay() {}, run: (_c, a) => ran.push(a.argv),
  });
  const view = new Card({ focus_handle: () => ({ focus() {} }) });
  card = { kind: "nvim", machine: null };
  view.submit();
  card = { kind: "nvim", machine: "duat" };
  view.submit();
  assert.deepEqual(ran[0], ["/h/mods/herdr-nvim/bin/herdr-nvim", "app-install-nvim", "--pause"]);
  assert.equal(ran[1][0], "sh");
  assert.match(ran[1][2], /\$HOME\/\.config\/herdr-app/);
  assert.deepEqual(ran[1].slice(4), ["app-install-nvim", "--pause"]);
});
