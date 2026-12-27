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

// remote.js on a stand-in app and machine: `run` changes the panes as the app would, and `exec`
// answers for duat, whose herdr-nvim fails when it is asked for a pane (its window is closed).
function remoteTab({ shown = [], parked = null, daemons = [], nvim = true } = {}) {
  const tab = "duat/t1", ran = [], execs = [], notices = [], cards = [];
  let panes = [{ pane: "duat/p0", terminal: "duat/t10", tab }, ...shown];
  const nvims = new Set([...shown.map((p) => p.terminal).filter(Boolean), ...(parked ? [parked] : [])]);
  const doc = { result: { value: { spaces: [{ id: "s1", tabs: [{ id: "t0", root: { id: "r0" } }, { id: "t1", root: { id: "r1" } }] }] } } };
  const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
  const lib = load(mod("herdr-nvim", "lib.js"), ["binArgv", "remoteCtx", "runBin"], {
    appHome: () => "/h", exec: async (cmd, args, opts) => exec(cmd, args, opts),
  });
  async function exec(cmd, args, opts) {
    assert.equal(opts.on, "duat");
    const what = args[1]?.includes("app-nvim-check") ? "look" : args[1]?.includes("--label") ? "shown" : args.slice(3).join(" ") || cmd;
    execs.push(what);
    if (what === "look") {
      if (!nvim) return { code: 3, stdout: '{"nvim_missing":{"need":"0.10"}}\n', stderr: "no nvim" };
      return ok(['{"ok":true}', '{"file":null,"tab_root":"/w"}', JSON.stringify(daemons), JSON.stringify(doc)].join("\n") + "\n");
    }
    if (what === "shown") return ok("t20\n");
    return ok("");
  }
  const remote = load(mod("herdr-nvim", "remote.js"), ["ensureNvim", "onRemote"], {
    ...lib, bare, machineOf, exec, panes: () => panes,
    notify: (n) => notices.push(n), openCard: (c) => cards.push(c),
    appConfig: async () => ({ across: "down", beside: "right" }),
    nvimPanes: () => panes.filter((p) => nvims.has(p.terminal)).map((p) => p.terminal),
    parkedNvim: () => parked,
    previewPane: () => panes.find((p) => p.mod === "herdr-nvim")?.pane ?? null,
    run: (name, args) => {
      ran.push([name, args]);
      if (name === "pane.close") panes = panes.filter((p) => p.pane !== args.pane);
      if (name !== "pane.split") return;
      panes.push(args.mod ? { pane: "duat/p9", terminal: null, mod: args.mod, tab } : { pane: "duat/p9", terminal: "duat/t20", tab });
      if (!args.mod) nvims.add("duat/t20");
    },
  });
  const at = { space: "duat/s1", tab, terminal: "duat/t10", cwd: null };
  return { ...remote, at, ran, execs, notices, cards };
}
const NVIM = { pane: "duat/p5", terminal: "duat/t15", tab: "duat/t1" };
const PREVIEW = { pane: "duat/p6", terminal: null, mod: "herdr-nvim", tab: "duat/t1" };

test("nvim of a remote tab opens beside the whole tab, in a pane this window makes", async () => {
  const t = remoteTab();
  assert.deepEqual(await t.onRemote("toggle", ["--state", "open"], t.at), { terminal: "duat/t20" });
  assert.equal(t.ran.length, 1);
  const [name, split] = t.ran[0];
  assert.equal(name, "pane.split");
  assert.equal(split.pane, "duat/r1");
  assert.equal(split.direction, "right");
  assert.deepEqual(split.argv.slice(4), ["sidebar", "--cwd", "/w"]);
  assert.deepEqual(t.execs, ["look", "shown"]);
});

test("a parked nvim that wasn't shown again is ended before a new one", async () => {
  const t = remoteTab({ parked: "duat/t14" });
  await t.onRemote("toggle", ["--state", "open"], t.at);
  assert.deepEqual(t.ran.map(([name, a]) => [name, a.terminal]), [["terminal.kill", "duat/t14"], ["pane.split", undefined]]);
});

test("Source on a remote tab puts nvim in the preview's place, and an open nvim is left alone", async () => {
  const t = remoteTab({ shown: [PREVIEW] });
  assert.deepEqual(await t.onRemote("toggle", ["--state", "open"], t.at), { terminal: "duat/t20", closed_preview: "duat/p6" });
  assert.deepEqual(t.ran.map(([name, a]) => [name, a.pane, a.direction]), [["pane.split", "duat/p6", "down"], ["pane.close", "duat/p6", undefined]]);
  const open = remoteTab({ shown: [NVIM] });
  assert.deepEqual(await open.onRemote("toggle", ["--state", "open"], open.at), { terminal: "duat/t15" });
  assert.deepEqual([open.ran, open.execs], [[], []]);
});

test("a preview of a remote tab takes nvim's place, or opens beside the tab", async () => {
  const t = remoteTab({ shown: [NVIM] });
  assert.deepEqual(await t.onRemote("app-preview", ["--file", "/w/a.md"], t.at), { preview: true, closed: "duat/t15" });
  assert.deepEqual(t.ran.map(([name, a]) => [name, a.pane]), [["pane.split", "duat/p5"], ["pane.close", "duat/p5"]]);
  assert.deepEqual(t.ran[0][1].props, { preview: "/w/a.md", tab: "duat/t1" });
  const alone = remoteTab();
  assert.deepEqual(await alone.onRemote("toggle", ["--state", "open", "--preview", "/w/a.md"], alone.at), { preview: true });
  assert.deepEqual(alone.ran.map(([name, a]) => [name, a.pane]), [["pane.split", "duat/r1"]]);
});

test("a file opened in a remote tab without nvim: nvim runs and shows first, then herdr-nvim opens it", async () => {
  const t = remoteTab();
  assert.equal(await t.onRemote("open", ["--no-focus", "/w/a.js"], t.at), undefined);
  assert.match(t.execs[1], /^fs /);
  assert.deepEqual([t.execs[0], t.execs[2]], ["look", "shown"]);
  const open = remoteTab({ shown: [NVIM] });
  assert.equal(await open.onRemote("open", ["/w/a.js"], open.at), undefined);
  assert.deepEqual(open.ran, []);
  assert.equal(await open.onRemote("app-current", [], open.at), undefined);
});

test("an old nvim over there restarts, unless it has work", async () => {
  const daemon = { tab_id: "s1:t1", stale: true, unsaved_buffers: 0, pending_comments: 0 };
  const clean = remoteTab({ daemons: [daemon] });
  await clean.onRemote("toggle", ["--state", "open"], clean.at);
  assert.ok(clean.execs.includes("daemons stop s1:t1"));
  assert.deepEqual(clean.notices, []);
  const dirty = remoteTab({ daemons: [{ ...daemon, unsaved_buffers: 1 }] });
  await dirty.onRemote("toggle", ["--state", "open"], dirty.at);
  assert.ok(!dirty.execs.some((e) => e.startsWith("daemons")));
  assert.match(dirty.notices[0].body, /unsaved work/);
});

test("without Neovim over there the card opens, and no pane", async () => {
  const t = remoteTab({ nvim: false });
  assert.equal(await t.onRemote("toggle", ["--state", "open"], t.at), null);
  assert.deepEqual(t.cards, [{ kind: "nvim", machine: "duat", need: "0.10" }]);
  assert.deepEqual([t.ran, t.notices], [[], []]);
});

test("cmd-o makes sure of nvim on a remote tab only", async () => {
  const t = remoteTab();
  assert.equal(await t.ensureNvim({ ...t.at, tab: "t1" }), true);
  assert.deepEqual(t.ran, []);
  assert.equal(await t.ensureNvim(t.at), true);
  assert.equal(t.ran[0][0], "pane.split");
});
