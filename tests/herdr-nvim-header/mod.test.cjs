// mods/herdr-nvim-header: the pane header mod. Its licence is herdr-nvim's (MIT, from upstream).
// pane-base.js and mod.json must match the upstream snapshot. main.js is upstream's plus the
// header section of services/herdr-nvim/local-changes.patch (the remote-tab change).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { load, mod } = require("../support/load.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const MOD = path.join(ROOT, "mods", "herdr-nvim-header");
const UPSTREAM = path.join(ROOT, "services", "herdr-nvim", "upstream", "herdr-app", "mods", "herdr-nvim-header");
const PATCH = path.join(ROOT, "services", "herdr-nvim", "local-changes.patch");
const HEADER_FILE = mod("herdr-nvim-header", "main.js");

test("mod.json is a valid manifest with no place of its own", () => {
  const m = JSON.parse(fs.readFileSync(path.join(MOD, "mod.json"), "utf8"));
  assert.strictEqual(m.place, "none");
  assert.match(m.title, /herdr-nvim/);
});

test("main.js exports the header class, and pane-base.js is present", () => {
  const src = fs.readFileSync(path.join(MOD, "main.js"), "utf8");
  assert.match(src, /export default class Header extends Pane/);
  assert.ok(fs.existsSync(path.join(MOD, "pane-base.js")));
});

test("pane-base.js and mod.json match the upstream commit the repo vendors", { skip: !fs.existsSync(UPSTREAM) }, () => {
  for (const f of ["pane-base.js", "mod.json"]) {
    assert.ok(fs.readFileSync(path.join(MOD, f)).equals(fs.readFileSync(path.join(UPSTREAM, f))), `${f} is upstream's`);
  }
});

test("main.js is upstream's with the header section of local-changes.patch applied", { skip: !fs.existsSync(UPSTREAM) }, () => {
  // The patch is one file of sections, each starting with "diff -ruN"; take the header's.
  const all = fs.readFileSync(PATCH, "utf8");
  const start = all.indexOf("diff -ruN a/mods/herdr-nvim-header/main.js ");
  assert.ok(start >= 0, "the patch has a section for the header");
  const next = all.indexOf("\ndiff -ruN ", start + 1);
  const section = all.slice(start, next < 0 ? undefined : next + 1);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "header-patch-"));
  try {
    const dir = path.join(work, "herdr-app", "mods", "herdr-nvim-header");
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(UPSTREAM, "main.js"), path.join(dir, "main.js"));
    fs.writeFileSync(path.join(work, "header.patch"), section);
    const r = spawnSync("patch", ["-p1", "-s", "-i", path.join(work, "header.patch")], { cwd: work, encoding: "utf8" });
    assert.strictEqual(r.status, 0, r.stderr || r.stdout);
    assert.ok(fs.readFileSync(path.join(dir, "main.js")).equals(fs.readFileSync(path.join(MOD, "main.js"))), "main.js is upstream plus the patch");
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test("LICENSE is the upstream MIT licence, and NOTICE credits Herdr for pane-base.js", () => {
  assert.match(fs.readFileSync(path.join(MOD, "LICENSE"), "utf8"), /^MIT License/);
  assert.match(fs.readFileSync(path.join(MOD, "NOTICE"), "utf8"), /pane-base\.js is Herdr Desktop's shipped pane mod/);
  assert.ok(fs.existsSync(path.join(MOD, "LICENSE-herdr-desktop")));
});

// ---- behaviour, with the app's functions stubbed ----

const NAMES = ["machineOf", "bare", "runBin", "Header"];

// Objects made inside the vm context have another Object prototype; compare them as plain data.
const plain = (x) => JSON.parse(JSON.stringify(x));

// A fresh copy of the header class, with the app's functions recorded in `calls`.
function harness({ spaces = [], panes = [], terminals = [], props = {}, texts = {}, runOut = null, onRead = () => {} } = {}) {
  const calls = { exec: [], readTextFile: [], watchFolder: [], sleeps: 0 };
  const globals = {
    Pane: class {
      init() {}
    },
    div: () => ({}),
    h_flex: () => ({}),
    appHome: () => "/home/kenny/.config/herdr-app",
    exec: async (cmd, args, opts) => {
      calls.exec.push({ cmd, args, opts });
      return runOut ? runOut(cmd, args, opts) : { code: 0, stdout: "{}", stderr: "" };
    },
    readTextFile: async (p, opts) => {
      calls.readTextFile.push({ p, opts });
      onRead();
      return texts[p] ?? null;
    },
    watchFolder: async (dir) => {
      calls.watchFolder.push(dir);
      return [];
    },
    spaces: () => spaces,
    panes: () => panes,
    terminals: () => terminals,
    props: () => props,
    shared: () => ({}),
    theme: () => ({}),
    run: () => {},
  };
  const api = load(HEADER_FILE, NAMES, globals);
  return { api, calls };
}

test("a local tab's ids are passed as they are", () => {
  const { api } = harness({ spaces: [{ id: "sp1", tabs: [{ id: "tb1" }] }] });
  const h = new api.Header();
  const ctx = JSON.parse(h.ctxOf({ role: "nvim", tab: "tb1", terminal: "t5" }));
  assert.deepStrictEqual(ctx, { space: "sp1", tab: "tb1", terminal: "t5", cwd: null });
});

test("a remote tab's ids go bare in the context", () => {
  const { api } = harness({ spaces: [{ id: "duat/sp1", tabs: [{ id: "duat/tb1" }] }] });
  const h = new api.Header();
  const ctx = JSON.parse(h.ctxOf({ role: "nvim", tab: "duat/tb1", terminal: "duat/t5" }));
  assert.deepStrictEqual(ctx, { space: "sp1", tab: "tb1", terminal: "t5", cwd: null });
});

test("a remote nvim pane's tab comes out qualified, so its space is found", () => {
  // The app's label holds the tab bare, on the terminal's machine.
  const { api } = harness({
    props: { terminal: "duat/t188" },
    terminals: [{ address: "duat/t188", labels: { "herdr-nvim.sidebar": "tb1" } }],
    spaces: [{ id: "duat/sp1", tabs: [{ id: "duat/tb1" }] }],
  });
  const h = new api.Header();
  const r = h.role();
  assert.deepStrictEqual(plain(r), { role: "nvim", tab: "duat/tb1", terminal: "duat/t188" });
  assert.deepStrictEqual(JSON.parse(h.ctxOf(r)), { space: "sp1", tab: "tb1", terminal: "t188", cwd: null });
});

test("a local nvim pane's tab is used as it is", () => {
  const { api } = harness({
    props: { terminal: "t5" },
    terminals: [{ address: "t5", labels: { "herdr-nvim.sidebar": "tb1" } }],
  });
  assert.deepStrictEqual(plain(new api.Header().role()), { role: "nvim", tab: "tb1", terminal: "t5" });
});

test("machineOf and bare split a machine prefix off an id", () => {
  const { api } = harness();
  assert.strictEqual(api.machineOf("duat/tb1"), "duat");
  assert.strictEqual(api.machineOf("tb1"), null);
  assert.strictEqual(api.bare("duat/tb1"), "tb1");
  assert.strictEqual(api.bare("tb1"), "tb1");
});

test("runBin runs the binary here for a local tab", async () => {
  const { api, calls } = harness();
  await api.runBin(["app-current", "--ctx", "{}"], null);
  assert.strictEqual(calls.exec[0].cmd, "/home/kenny/.config/herdr-app/mods/herdr-nvim/bin/herdr-nvim");
  assert.deepStrictEqual(calls.exec[0].args, ["app-current", "--ctx", "{}"]);
});

test("runBin runs the binary on the tab's machine for a remote tab", async () => {
  const { api, calls } = harness();
  await api.runBin(["app-current", "--ctx", "{}"], "duat");
  assert.strictEqual(calls.exec[0].cmd, "sh");
  assert.strictEqual(calls.exec[0].opts.on, "duat");
  assert.ok(calls.exec[0].args.includes("app-current"));
});

test("following a remote tab asks duat's herdr-nvim and reads the file there, polling", async () => {
  const watch = "/home/kenny/.local/state/herdr-nvim/app-current/sp1_tb1.json";
  const texts = { [watch]: JSON.stringify({ file: "/home/kenny/INDEX.md" }) };
  let h;
  const { api, calls } = harness({
    spaces: [{ id: "duat/sp1", tabs: [{ id: "duat/tb1" }] }],
    texts,
    onRead: () => { h.closed = true; }, // stop after one read
    runOut: (cmd, args) => (args.includes("app-current")
      ? { code: 0, stdout: JSON.stringify({ file: null, watch }), stderr: "" }
      : { code: 0, stdout: "", stderr: "" }),
  });
  const cx = {
    spawn: (fn) => {
      const p = fn(cx);
      h.pending = p;
      return p;
    },
    sleep: async () => {
      calls.sleeps++;
    },
    notify: () => {},
  };
  h = new api.Header();
  h.follow({ role: "nvim", tab: "duat/tb1", terminal: "duat/t5" }, cx);
  await h.pending;
  assert.strictEqual(calls.exec[0].opts.on, "duat", "app-current runs on duat");
  assert.strictEqual(calls.watchFolder.length, 0, "a remote folder is not watched from here");
  assert.strictEqual(calls.sleeps, 1, "the remote file is polled");
  assert.deepStrictEqual(plain(calls.readTextFile[0]), { p: watch, opts: { on: "duat" } });
  assert.strictEqual(h.file, "/home/kenny/INDEX.md");
});

test("following a local tab still watches the folder and reads the file here", async () => {
  const watch = "/home/kenny/.local/state/herdr-nvim/app-current/sp1_tb1.json";
  const texts = { [watch]: JSON.stringify({ file: "/home/kenny/notes.md" }) };
  let h;
  const { api, calls } = harness({
    spaces: [{ id: "sp1", tabs: [{ id: "tb1" }] }],
    texts,
    onRead: () => { h.closed = true; }, // stop after one read
    runOut: (cmd, args) => (args.includes("app-current")
      ? { code: 0, stdout: JSON.stringify({ file: null, watch }), stderr: "" }
      : { code: 0, stdout: "", stderr: "" }),
  });
  const cx = {
    spawn: (fn) => {
      const p = fn(cx);
      h.pending = p;
      return p;
    },
    sleep: async () => {},
    notify: () => {},
  };
  h = new api.Header();
  h.follow({ role: "nvim", tab: "tb1", terminal: "t5" }, cx);
  await h.pending;
  assert.strictEqual(calls.exec[0].cmd, "/home/kenny/.config/herdr-app/mods/herdr-nvim/bin/herdr-nvim");
  assert.strictEqual(calls.exec[0].opts, undefined, "no machine for a local tab");
  assert.strictEqual(calls.watchFolder.length, 1, "the local folder is watched");
  assert.deepStrictEqual(plain(calls.readTextFile[0]), { p: watch, opts: { on: null } });
  assert.strictEqual(h.file, "/home/kenny/notes.md");
});
