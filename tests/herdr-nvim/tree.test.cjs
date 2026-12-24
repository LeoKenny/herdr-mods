// herdr-nvim's local patch, the file tree and the preview: they stay fresh when Herdr refuses a
// folder watch, git marks follow `git add` and commits, the folder a tab gets later shows, links to
// folders open, and a file whose name ends in a number opens as itself. The view runs with stand-ins
// for the app (its watch, its timer, its elements); folders, git and the shell code are real.

const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFile, execFileSync } = require("node:child_process");
const { load, mod } = require("../support/load.cjs");

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete ENV[name];

let dir, ran;
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nvim-tree-")));
  ran = [];
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const at = (...names) => path.join(dir, ...names);
const write = (file, text = "x\n") => (fs.mkdirSync(path.dirname(at(file)), { recursive: true }), fs.writeFileSync(at(file), text));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function repo(name) {
  fs.mkdirSync(at(name), { recursive: true });
  git(at(name), "init", "-q");
  write(`${name}/sub/a.txt`);
  write(`${name}/top.txt`);
  git(at(name), "add", ".");
  git(at(name), "commit", "-qm", "1");
}

// Herdr's exec, run for real; one that can't start rejects.
const exec = (cmd, args, { cwd } = {}) => new Promise((done, fail) => {
  ran.push([cmd, ...args]);
  execFile(cmd, args, { cwd, env: ENV }, (e, stdout, stderr) => (e && typeof e.code !== "number" ? fail(e) : done({ code: e?.code ?? 0, stdout, stderr })));
});
const statuses = () => ran.filter((argv) => argv.includes("status")).length;
const listings = () => ran.filter((argv) => argv[0] === "sh").length;

async function until(check, what = String(check)) {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`never: ${what}`);
}
// Long enough for what must not happen to have started.
const quiet = () => new Promise((r) => setTimeout(r, 80));

// Stand-ins for the app: watches and sleeps wait until the test ends them.
function app() {
  const a = { now: 1e6, files: true, refused: new Set(), watches: [], sleeps: [], drawn: 0, tried: [] };
  a.watchFolder = (folder) => {
    a.tried.push(folder);
    if (a.refused.has(folder)) return Promise.reject(new Error("too many folders"));
    let end;
    const watch = new Promise((resolve) => (end = resolve));
    const entry = { folder, end: (paths) => { a.watches = a.watches.filter((w) => w !== entry); end(paths); } };
    a.watches.push(entry);
    watch.cancel = () => entry.end([]);
    return watch;
  };
  a.watching = (folder) => a.watches.some((w) => w.folder === folder);
  a.changed = (folder, ...paths) => a.watches.filter((w) => w.folder === folder).forEach((w) => w.end(paths));
  // The time passes for every sleep of `ms`.
  a.pass = async (ms) => {
    await until(() => a.sleeps.some((s) => s.ms === ms), `a sleep of ${ms}`);
    a.now += ms;
    const due = a.sleeps.filter((s) => s.ms === ms);
    a.sleeps = a.sleeps.filter((s) => s.ms !== ms);
    for (const s of due) s.wake();
  };
  a.waits = (ms) => a.sleeps.filter((s) => s.ms === ms).length;
  a.cx = {
    focus_handle: () => ({ focus() {}, is_focused: () => false }),
    notify: () => a.drawn++,
    spawn: (fn) => { fn(a.cx); },
    sleep: (ms) => new Promise((wake) => a.sleeps.push({ ms, wake })),
  };
  a.Date = { now: () => a.now };
  return a;
}

const LIST = 5000, LINKS = 3000, GIT = 2000, STATE = 700;

// Any element: every method gives it back.
const element = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : element), apply: () => element });

function treeJs() {
  return load(mod("herdr-nvim", "tree.js"), ["listFolder", "gitMarks", "gitDir", "realFolder", "markOf"], { exec });
}

function modelJs(globals = {}) {
  return load(mod("herdr-nvim", "tree-model.js"), ["TreeModel", "GIT_EVERY_MS", "dirname"], { ...treeJs(), ...globals });
}

// The tree of a tab in `cwd` (null: none yet). `state`: what the tab's nvim wrote.
function tree(cwd, { a = app(), state = {}, watch = null } = {}) {
  const opened = [];
  const t = { a, cwd, state, opened, focused: { space: "s", tab: "t", pane: null, cwd } };
  const none = () => {};
  const { Tree } = load(mod("herdr-nvim", "tree-view.js"), ["Tree"], {
    ...treeJs(), ...modelJs({ Date: a.Date }), Date: a.Date,
    ...load(mod("herdr-nvim", "tree-parts.js"), ["TabRoots", "KeyboardHandover"], { focused: () => t.focused }),
    ...load(mod("herdr-nvim", "ops.js"), ["inside", "tabOf", "request"], { focused: () => t.focused }),
    ...load(mod("herdr-nvim", "preview.js"), ["previewKind"]),
    ACTIONS: new Map(), VirtualListScrollHandle: { new: () => ({ scroll_to_item: none }) },
    div: () => element, svg: () => element, v_flex: () => element, h_flex: () => element, v_virtual_list: () => element,
    Scrollbar: element, theme: () => element,
    focused: () => t.focused, spaces: () => [], panes: () => [], layout: none, panelState: () => ({ files: a.files }),
    shared: none, setShared: none, notify: none, run: none, nextCommand: () => new Promise(none), nvimPanes: () => [],
    readTextFile: async () => JSON.stringify(t.state), watchFolder: a.watchFolder,
    current: async () => ({ file: null, watch, tab_root: t.focused.cwd }), fsOp: async () => null,
    nvim: async (...args) => (opened.push(args), null),
  });
  t.view = new Tree(a.cx);
  t.view.render(a.cx);
  t.names = () => t.view.model.root ? t.view.model.rows().map((r) => r.abs.slice(t.view.model.root.length + 1)) : [];
  t.row = (name) => t.view.model.rows().find((r) => r.abs === `${t.view.model.root}/${name}`);
  t.mark = (name) => t.view.model.marks[at(name)] ?? null;
  t.ready = () => until(() => t.view.model.marksShown, "the first listing");
  return t;
}

// ── 1: a watch that is refused ─────────────────────────────────────────────

test("a folder Herdr won't watch is listed on a timer, and the watch isn't tried again", async () => {
  write("w/a.txt");
  const a = app();
  a.refused.add(at("w"));
  const t = tree(at("w"), { a });
  await until(() => a.waits(LIST) === 1);
  assert.equal(t.view.error, null);
  write("w/b.txt");
  await a.pass(LIST);
  await until(() => t.names().includes("b.txt"));
  await until(() => a.waits(LIST) === 1);
  assert.equal(a.tried.filter((f) => f === at("w")).length, 1);
});

test("on the timer too, a tree with Files closed lists nothing, and catches up when shown", async () => {
  write("w/a.txt");
  const a = app();
  a.refused.add(at("w"));
  const t = tree(at("w"), { a });
  await until(() => a.waits(LIST) === 1);
  a.files = false;
  write("w/b.txt");
  const before = ran.length;
  await a.pass(LIST);
  await until(() => a.waits(LIST) === 1);
  assert.equal(ran.length, before);
  a.files = true;
  t.view.render(a.cx);
  await until(() => t.names().includes("b.txt"));
});

test("a folder that is gone ends with the error, without a timer", async () => {
  const a = app();
  a.refused.add(at("gone"));
  const t = tree(at("gone"), { a });
  await until(() => t.view.error);
  await quiet();
  assert.equal(a.waits(LIST), 0);
});

test("the timer ends with its root, and when the view closes", async () => {
  write("w/a.txt");
  write("v/a.txt");
  const a = app();
  a.refused.add(at("w")).add(at("v"));
  const t = tree(at("w"), { a });
  await until(() => a.waits(LIST) === 1);
  t.view.setRoot(at("v"), a.cx);
  await until(() => a.waits(LIST) === 2);
  await a.pass(LIST);
  await until(() => a.waits(LIST) === 1);
  t.view.close();
  await a.pass(LIST);
  await quiet();
  assert.equal(a.waits(LIST), 0);
});

test("nvim's file is followed when its state folder can't be watched", async () => {
  write("w/sub/a.txt");
  const a = app();
  a.refused.add("/state");
  const t = tree(at("w"), { a, watch: "/state/t.json" });
  await until(() => a.waits(STATE) === 1);
  t.state = { file: at("w/sub/a.txt") };
  await a.pass(STATE);
  await until(() => t.view.current === at("w/sub/a.txt"));
  assert.ok(t.names().includes("sub/a.txt"));
});

test("a tab switch gives the watch of nvim's state folder back, and so does closing", async () => {
  write("w/a.txt");
  const t = tree(at("w"), { watch: "/state/t.json" }), { a } = t;
  const waiting = () => a.watches.filter((w) => w.folder === "/state").length;
  await until(() => waiting() === 1);
  t.focused = { ...t.focused, tab: "u" };
  t.view.render(a.cx);
  await until(() => a.tried.filter((f) => f === "/state").length === 2);
  assert.equal(waiting(), 1);
  t.view.close();
  assert.equal(a.watches.length, 0);
});

test("a preview whose folder can't be watched looks at the file every 2 s", async () => {
  let content = "one", stamp = "1", wake = null, tries = 0, reads = 0;
  const { Preview } = load(mod("herdr-nvim", "preview.js"), ["Preview"], {
    bare: (id) => id, machineOf: () => null, panes: () => [], shared: () => null, setShared() {},
    exec: async () => ({ code: 0, stdout: stamp }), watchFolder: async () => { tries++; throw new Error("refused"); },
    appHome: () => "/h", fs: { readFile: async () => (reads++, content) },
  });
  const cx = { notify() {}, spawn: (fn) => { fn(cx); }, sleep: () => new Promise((r) => (wake = r)) };
  const view = new Preview({ preview: "/w/a.md", tab: "t" }, cx);
  await until(() => wake);
  const before = reads;
  const next = () => { const w = wake; wake = null; w(); };
  next();
  await until(() => wake);
  assert.equal(reads, before, "unchanged: not read again");
  [content, stamp] = ["two", "2"];
  next();
  await until(() => view.shown.text === "two");
  assert.equal(tries, 1);
  await until(() => wake);
  view.close();
  next();
  await quiet();
  assert.equal(wake, null);
});

// ── 2: git marks ───────────────────────────────────────────────────────────

// Changes a file, then `git add` and commit: only the git folder's watch says so.
async function marksFollow(t, root, file, gitFolder) {
  const { a } = t, index = `${gitFolder}/index`;
  await t.ready();
  await until(() => a.watching(gitFolder), `a watch of ${gitFolder}`);
  write(file, "new\n");
  a.now += GIT;
  a.changed(at(root), at(file));
  await until(() => t.mark(file) === "M");
  await until(() => a.watching(gitFolder) && a.watching(at(root)));
  git(at(root), "commit", "-qam", "2");
  a.now += GIT;
  a.changed(gitFolder, `${index}.lock`, index, `${gitFolder}/logs/HEAD`);
  await until(() => t.mark(file) === null);
}

test("git marks go after a commit", async () => {
  repo("r");
  await marksFollow(tree(at("r")), "r", "r/top.txt", at("r/.git"));
});

test("git marks go after a commit in a subfolder of a repo", async () => {
  repo("r");
  await marksFollow(tree(at("r/sub")), "r/sub", "r/sub/a.txt", at("r/.git"));
});

test("git marks go after a commit in a worktree", async () => {
  repo("r");
  git(at("r"), "worktree", "add", "-q", at("wt"));
  await marksFollow(tree(at("wt")), "wt", "wt/top.txt", at("r/.git/worktrees/wt"));
});

test("a file added with git add gets its mark", async () => {
  repo("r");
  const t = tree(at("r")), { a } = t;
  await t.ready();
  await until(() => a.watching(at("r/.git")));
  write("r/new.txt");
  git(at("r"), "add", "new.txt");
  a.now += GIT;
  a.changed(at("r/.git"), at("r/.git/index"));
  await until(() => t.mark("r/new.txt") === "A");
});

test("other changes in the git folder ask git nothing; the folder itself does", async () => {
  repo("r");
  const t = tree(at("r")), { a } = t;
  await t.ready();
  await until(() => a.watching(at("r/.git")));
  a.now += GIT;
  const before = statuses();
  a.changed(at("r/.git"), at("r/.git/worktrees/wt/index"), at("r/.git/index.lock"), at("r/.git/logs/refs/heads/x"));
  await until(() => a.watching(at("r/.git")));
  await quiet();
  assert.equal(statuses(), before);
  a.changed(at("r/.git"), at("r/.git"));
  await until(() => statuses() === before + 1);
});

test("both loops share one git status per GIT_EVERY_MS, and one more once it is up", async () => {
  repo("r");
  const t = tree(at("r")), { a } = t;
  await t.ready();
  await until(() => a.watching(at("r/.git")) && a.watching(at("r")));
  const before = statuses();
  a.changed(at("r/.git"), at("r/.git/index"));
  a.changed(at("r"), at("r/top.txt"));
  await until(() => a.watching(at("r/.git")) && a.watching(at("r")));
  a.changed(at("r/.git"), at("r/.git/HEAD"));
  await until(() => a.watching(at("r/.git")));
  await quiet();
  assert.equal(statuses(), before);
  assert.equal(a.waits(GIT), 1);
  await a.pass(GIT);
  await until(() => statuses() === before + 1);
  await quiet();
  assert.equal(statuses(), before + 1);
});

test("with Files closed the git folder's changes only mark the tree stale", async () => {
  repo("r");
  const t = tree(at("r")), { a } = t;
  await t.ready();
  await until(() => a.watching(at("r/.git")));
  a.files = false;
  a.now += GIT;
  const before = ran.length;
  a.changed(at("r/.git"), at("r/.git/index"));
  await until(() => t.view.stale);
  await quiet();
  assert.equal(ran.length, before);
});

test("the git folder's watch ends with the root; a folder outside a repo has none", async () => {
  repo("r");
  write("plain/a.txt");
  const t = tree(at("r")), { a } = t;
  await t.ready();
  await until(() => a.watching(at("r/.git")) && a.watching(at("r")));
  t.view.setRoot(at("plain"), a.cx);
  await until(() => a.watching(at("plain")));
  await quiet();
  assert.deepEqual(a.watches.map((w) => w.folder), [at("plain")]);
});

test("a git folder Herdr won't watch brings the marks on a timer; with both refused, one timer is left", async () => {
  repo("r");
  const a = app();
  a.refused.add(at("r/.git"));
  const t = tree(at("r"), { a });
  await t.ready();
  await until(() => a.waits(LIST) === 1);
  write("r/top.txt", "new\n");
  await a.pass(LIST);
  await until(() => t.mark("r/top.txt") === "M");
  t.view.close();

  const b = app();
  b.refused.add(at("r/.git")).add(at("r"));
  await tree(at("r"), { a: b }).ready();
  await until(() => b.waits(LIST));
  for (let i = 0; i < 2; i++) { await b.pass(LIST); await until(() => b.waits(LIST)); await quiet(); }
  assert.equal(b.waits(LIST), 1);
});

test("a git status that answers late doesn't replace a newer one", async () => {
  const answers = [];
  const { TreeModel } = modelJs({ gitMarks: () => new Promise((r) => answers.push(r)) });
  const m = new TreeModel();
  m.reset("/w");
  const first = m.refreshMarks(), second = m.refreshMarks();
  answers[1]({ "/w/a": "A" });
  await second;
  answers[0]({ "/w/a": "M" });
  await first;
  assert.deepEqual(m.marks, { "/w/a": "A" });
});

// ── 3: the folder a tab gets later ─────────────────────────────────────────

test("the tree shows the folder once the tab has one, and asks for it once", async () => {
  write("w/a.txt");
  const t = tree(null), { a } = t;
  await quiet();
  assert.equal(t.view.model.root, null);
  t.focused = { ...t.focused, cwd: at("w") };
  let asked = 0;
  const adopt = t.view.adopt;
  t.view.adopt = function (...args) { asked++; return adopt.apply(this, args); };
  for (let i = 0; i < 3; i++) t.view.render(a.cx);
  await until(() => t.names().includes("a.txt"));
  t.view.render(a.cx);
  await quiet();
  assert.equal(asked, 1);
});

// ── 4: links to folders ────────────────────────────────────────────────────

test("a link to a folder is a folder that says it is a link; other links stay files", async () => {
  write("w/real/a.txt");
  write("w/file.txt");
  fs.symlinkSync("real", at("w/linked"));
  fs.symlinkSync("file.txt", at("w/to-file"));
  fs.symlinkSync("nothing", at("w/broken"));
  const { entries } = await treeJs().listFolder(at("w"));
  assert.deepEqual(entries, [
    { name: "linked", dir: true, link: true }, { name: "real", dir: true },
    { name: "broken", dir: false }, { name: "file.txt", dir: false }, { name: "to-file", dir: false },
  ]);
});

test("a folder replaced by a link to it is another row", async () => {
  write("w/one/a.txt");
  const m = new (modelJs().TreeModel)();
  m.reset(at("w"));
  await m.load(at("w"));
  fs.renameSync(at("w/one"), at("elsewhere"));
  fs.symlinkSync(at("elsewhere"), at("w/one"));
  assert.equal(await m.load(at("w")), true);
  assert.equal(await m.load(at("w")), false);
});

test("a linked folder opens, and what is in it is listed again while it is open", async () => {
  write("w/a.txt");
  write("else/sub/one.txt");
  fs.symlinkSync(at("else"), at("w/linked"));
  const t = tree(at("w")), { a } = t;
  await t.ready();
  t.view.render(a.cx);
  assert.equal(a.waits(LINKS), 0, "no timer while none is open");
  await t.view.openRow(t.row("linked"), a.cx);
  await t.view.openRow(t.row("linked/sub"), a.cx);
  assert.ok(t.names().includes("linked/sub/one.txt"));
  for (let i = 0; i < 3; i++) t.view.render(a.cx);
  assert.equal(a.waits(LINKS), 1, "one timer");

  write("else/sub/two.txt");
  await a.pass(LINKS);
  await until(() => t.names().includes("linked/sub/two.txt"));

  a.files = false;
  await until(() => a.waits(LINKS) === 1);
  const before = listings();
  await a.pass(LINKS);
  await until(() => a.waits(LINKS) === 1);
  assert.equal(listings(), before, "nothing is listed with Files closed");

  a.files = true;
  t.view.closeRow(t.row("linked"), a.cx);
  await a.pass(LINKS);
  await quiet();
  assert.equal(a.waits(LINKS), 0, "closed: the timer ends");
  await t.view.openRow(t.row("linked"), a.cx);
  t.view.render(a.cx);
  assert.equal(a.waits(LINKS), 1, "open again: it starts again");
});

test("a link that points back up opens one level at a time", async () => {
  write("w/a.txt");
  fs.symlinkSync("..", at("w/up"));
  const t = tree(at("w"));
  await t.ready();
  await t.view.openRow(t.row("up"), t.a.cx);
  assert.deepEqual(t.names(), ["up", "up/w", "a.txt"]);
});

test("a linked folder made the root is the real folder", async () => {
  write("w/a.txt");
  write("else/one.txt");
  fs.symlinkSync(at("else"), at("w/linked"));
  const t = tree(at("w"));
  await t.ready();
  await t.view.rootAt(at("w/linked"), t.a.cx);
  assert.equal(t.view.model.root, at("else"));
  await until(() => t.names().includes("one.txt"));
});

// ── 5: names that end in a number ──────────────────────────────────────────

test("a file whose name ends in :number is given to `open` with a line and a column", async () => {
  for (const name of ["log-12:30", "a:1:2", "b:+5", "plain.txt", "c:3.txt"]) write(`w/${name}`);
  const t = tree(at("w"));
  await t.ready();
  const target = async (name) => {
    await t.view.openRow(t.row(name), t.a.cx);
    return t.opened.pop()[1][1].slice(at("w").length + 1);
  };
  assert.equal(await target("log-12:30"), "log-12:30:1:1");
  assert.equal(await target("a:1:2"), "a:1:2:1:1");
  assert.equal(await target("b:+5"), "b:+5:1:1");
  assert.equal(await target("plain.txt"), "plain.txt");
  assert.equal(await target("c:3.txt"), "c:3.txt");
});
