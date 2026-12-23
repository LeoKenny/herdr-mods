// filetree's own logic: the folder listing, git's status, the icon lookup, the search and what a
// Bash command changed. The shell scripts run for real, in temporary folders.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { load, mod } = require("../support/load.cjs");

const ICONS = { file: "file", folder: "folder", fileNames: {}, fileExtensions: { js: "js" }, folderNames: { src: "src" }, light: { fileNames: {}, fileExtensions: {}, folderNames: {} } };
const shown = [];
let execs = async (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const M = load(mod("filetree", "main.js"), ["FileTree", "listDir", "parseStatus", "emptyGit", "fileIcon", "PER_FOLDER"], {
  View: class {}, ICONS, window: () => ({ platform: "linux" }), home: () => "/home/u",
  exec: (...a) => execs(...a), localStorage: { getItem: () => null, setItem: (_k, v) => shown.push(JSON.parse(v)) },
});

const cx = { notify() {}, spawn: (fn) => fn(cx), timer: { after() {} } };
function tree(root = "/w") {
  const t = new M.FileTree();
  Object.assign(t, {
    saved: new Map(), query: "", view: "tree", showHidden: true, history: [], flashes: new Map(), bashStarts: new Map(), recent: [],
    searchSeq: 0, input: { set_value() {} }, handle: { focus() {} }, config: { follow: true }, refresh() {}, closePreview() {},
  });
  t.reset(root, null);
  return t;
}
const temp = (fn) => async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "filetree-"));
  try { await fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test("a folder is listed with kinds, sizes and odd names, folders first", temp(async (dir) => {
  fs.mkdirSync(path.join(dir, "sub"));
  fs.mkdirSync(path.join(dir, ".git"));
  for (const f of ["a b.txt", "-n", "file10", "file2", ".hidden", "it's $x"]) fs.writeFileSync(path.join(dir, f), "12345");
  fs.symlinkSync("sub", path.join(dir, "link"));
  const { entries, more } = await M.listDir(dir, null);
  assert.deepEqual(entries.map((e) => e.name), ["sub", "-n", ".hidden", "a b.txt", "file2", "file10", "it's $x", "link"]);
  assert.equal(entries[0].dir, true);
  assert.equal(entries.at(-1).link, true);
  assert.equal(entries[1].size, 5);
  assert.equal(more, false);
}));

test("an empty folder, a missing one, and one with too many entries", temp(async (dir) => {
  assert.deepEqual((await M.listDir(dir, null)).entries.length, 0);
  await assert.rejects(M.listDir(path.join(dir, "gone"), null));
  for (let i = 0; i <= M.PER_FOLDER + 5; i++) fs.writeFileSync(path.join(dir, `f${i}`), "");
  const { entries, more } = await M.listDir(dir, null);
  assert.equal(entries.length, M.PER_FOLDER);
  assert.equal(more, true);
}));

test("a folder that is untracked or ignored as a whole marks what is in it", () => {
  const t = tree();
  t.git = Object.assign(M.emptyGit(), { prefix: "new/" });
  M.parseStatus("## main\0?? new/\0", t.git);
  assert.deepEqual(t.git.counts.get(""), [1, 0, 0]);
  assert.equal(t.underUntracked("a/b.txt"), true);
  t.git = Object.assign(M.emptyGit(), { prefix: "build/" });
  M.parseStatus("## main\0!! build/\0", t.git);
  assert.equal(t.isIgnored("a.o"), true);
  assert.equal(t.git.counts.size, 0);
});

test("a folder named like something every object has gets the plain icon", () => {
  for (const open of [true, false]) assert.match(M.fileIcon("constructor", true, open, true), /icons\/folder(-open)?\.svg$/);
  assert.match(M.fileIcon("src/x.js", false, false, false), /icons\/js\.svg$/);
});

// buildIndex answers when the test says.
function indexing() {
  const builds = [];
  execs = () => new Promise((r) => builds.push(() => r({ code: 0, stdout: "./src\n./src/deep\n//\n./src/deep/main.ts\n./src/deep/src.ts\n", stderr: "" })));
  return builds;
}
const settle = () => new Promise((r) => setImmediate(r));

test("keys typed while the index is built share the build, and text deleted meanwhile shows no hits", async () => {
  const builds = indexing(), t = tree();
  for (const q of ["m", "ma", "mai"]) t.search(q, cx);
  assert.equal(builds.length, 1);
  t.search("", cx);
  builds[0]();
  await settle();
  assert.equal(t.hits, null);
  assert.equal(t.searching, false);
  t.search("main", cx);
  await settle();
  assert.deepEqual(t.hits, ["src/deep/main.ts"]);
  assert.equal(builds.length, 1);
});

test("Enter on a folder above a hit goes to that folder", async () => {
  const builds = indexing(), t = tree();
  t.search("main", cx);
  builds[0]();
  await settle();
  t.open = () => {};
  t.cursor = "src";
  t.jump(cx);
  assert.equal(t.cursor, "src");
});

test("a change while a filter is active is found by the next search", async () => {
  const builds = indexing(), t = tree();
  t.search("main", cx);
  builds[0]();
  await settle();
  t.changed(["/w/new.txt"], cx);
  assert.ok(t.hits, "the hits stay");
  t.clearSearch(cx);
  t.search("new", cx);
  assert.equal(builds.length, 2);
});

test("what a long Bash command wrote early is still known when it ends", () => {
  const t = tree(), now = Date.now();
  t.recent = [{ at: now - 50000, paths: ["/w/a"] }, { at: now - 90000, paths: ["/w/b"] }];
  t.bashStarts.set("x", now - 60000);
  t.changed(["/w/c"], cx);
  assert.deepEqual(t.recent.map((r) => r.paths[0]), ["/w/a", "/w/c"]);
});

test("config.json's column holds until Σ is used", () => {
  const t = tree();
  Object.assign(t, { showSize: false, sizeChosen: false });
  t.savePrefs();
  assert.equal("showSize" in shown.at(-1), false);
  t.sizeChosen = true;
  t.savePrefs();
  assert.equal(shown.at(-1).showSize, false);
});
