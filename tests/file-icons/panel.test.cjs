// file-icons' panel: a refresh when an open folder is gone, and one folder watch at a time.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

function panel() {
  const disk = { "/a": ["d\0src\0f\0x.js\0"], "/a/src": ["f\0y.js\0"], "/b": [""] };
  let cwd = "/a";
  const waiting = [];
  const { Files, icon } = load(mod("file-icons", "main.js"), ["Files", "icon"], {
    View: class {}, ICONS: { file: "file", folder: "folder", fileNames: {}, fileExtensions: {}, folderNames: {}, light: { fileNames: {}, fileExtensions: {}, folderNames: {} } },
    spaces: () => [{ active: true, folder: cwd }], panes: () => [], focused: () => null, window: () => ({ platform: "linux" }),
    exec: async (cmd, args) => (cmd === "git" ? { code: 1 } : disk[args[3]] ? { code: 0, stdout: disk[args[3]][0] } : { code: 1, stderr: "" }),
    watchFolder: (dir) => {
      let end;
      const p = new Promise((r) => (end = r));
      const w = { dir };
      waiting.push(w);
      p.cancel = () => { waiting.splice(waiting.indexOf(w), 1); end([]); };
      return p;
    },
  });
  const cx = { notify() {}, spawn: (fn) => fn(cx), timer: { every() {} } };
  const files = new Files();
  files.init({}, cx);
  const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));
  return { files, icon, disk, cx, waiting, settle, go: (dir) => (cwd = dir) };
}

test("an open folder deleted from the disk is closed, and the rest goes on", async () => {
  const { files, disk, cx, settle } = panel();
  await settle();
  files.toggle("src", cx);
  await settle();
  assert.equal(files.entries.get("src").length, 1);
  delete disk["/a/src"];
  disk["/a"] = ["f\0x.js\0"];
  files.refresh(cx);
  await settle();
  assert.equal(files.error, null);
  assert.deepEqual([...files.folders], []);
  assert.deepEqual(files.entries.get("").map((e) => e.name), ["x.js"]);
});

test("going between folders leaves one watch", async () => {
  const { files, cx, waiting, settle, go } = panel();
  await settle();
  for (const dir of ["/b", "/a", "/b", "/a"]) {
    go(dir);
    files.refresh(cx);
    await settle();
  }
  assert.deepEqual(waiting.map((w) => w.dir), ["/a"]);
});

test("a folder named like something every object has gets the plain icon", () => {
  assert.match(panel().icon("constructor", true, true, true), /folder-open\.svg$/);
});
