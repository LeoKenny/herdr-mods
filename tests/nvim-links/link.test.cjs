// nvim-links: which terminal links open in herdr-nvim, at which line, and which
// are passed on to the next handler.

const { test, beforeEach } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const existing = new Set(["/w/app.ts", "/w/src/app.ts", "/w/photo.png", "/w/readme.pdf", "/w/log-12:30"]);
let calls = [];
let notes = [];
let openCode = 0;
let ran = [];

const { handleLink } = load(mod("nvim-links", "link.js"), ["handleLink"], {
  appHome: () => "/home/u/.config/herdr-app",
  notify: (n) => notes.push(n),
  run: (name) => ran.push(name),
  exec: async (program, args, opts) => {
    calls.push([program, args, opts?.on ?? null]);
    if (program === "printenv") return { code: 0, stdout: "/w\n" };
    if (program === "test") return { code: existing.has(args[1]) ? 0 : 1 };
    return { code: openCode, stderr: "boom" };
  },
});

const source = { tab: "t1", space: "s1", cwd: "/w", machine: undefined };
const file = (raw, extra = {}) => ({ kind: "file", raw, ...extra });

const opened = () => calls.find(([p]) => p === "/home/u/.config/herdr-app/mods/herdr-nvim/bin/herdr-nvim");

beforeEach(() => {
  calls = [];
  notes = [];
  openCode = 0;
  ran = [];
});

test("only file links in a tab are taken", async () => {
  assert.equal(await handleLink({ link: { kind: "url", raw: "https://x" }, source }), "pass");
  assert.equal(await handleLink({ link: file("/w/app.ts"), source: { cwd: "/w" } }), "pass", "no tab");
});

test("an absolute file opens at the line the link gives, in its tab and space", async () => {
  const r = await handleLink({ link: file("/w/app.ts:42", { path: "/w/app.ts", line: 42 }), source });
  assert.equal(r, "handled");
  assert.deepEqual(opened()[1], ["open", "--tab", "t1", "--space", "s1", "/w/app.ts:42"]);
});

test("each line form in the text is read: :42, :42:7, (42,7), #L42", async () => {
  const forms = {
    "/w/app.ts:42": "/w/app.ts:42",
    "/w/app.ts:42:7": "/w/app.ts:42:7",
    "/w/app.ts:42:7.": "/w/app.ts:42:7",
    "/w/app.ts(42,7)": "/w/app.ts:42:7",
    "/w/app.ts(42)": "/w/app.ts:42",
  };
  for (const [raw, target] of Object.entries(forms)) {
    calls = [];
    await handleLink({ link: file(raw), source });
    assert.equal(opened()[1].at(-1), target, raw);
  }
});

test("#L42 and ranges have no column, and column 0 counts as none", async () => {
  for (const raw of ["/w/app.ts#L42", "/w/app.ts#L42-L50", "/w/app.ts:42-50", "/w/app.ts:42:0", "/w/app.ts(42,0)"]) {
    calls = [];
    await handleLink({ link: file(raw), source });
    assert.equal(opened()[1].at(-1), "/w/app.ts:42", raw);
  }
});

test("the column Herdr gives is used, and the text's only with the same line", async () => {
  const target = async (raw, extra) => {
    calls = [];
    await handleLink({ link: file(raw, { path: "/w/app.ts", ...extra }), source });
    return opened()[1].at(-1);
  };
  assert.equal(await target("/w/app.ts:42:7", { line: 42, column: 9 }), "/w/app.ts:42:9");
  assert.equal(await target("/w/app.ts:42:7", { line: 42 }), "/w/app.ts:42:7");
  assert.equal(await target("/w/app.ts:42:7", { line: 5 }), "/w/app.ts:5");
  assert.equal(await target("/w/app.ts:42", { line: 42, column: 0 }), "/w/app.ts:42");
  assert.equal(await target("/w/app.ts", { column: 7 }), "/w/app.ts", "no column without a line");
});

test("a path without a line opens the file alone", async () => {
  await handleLink({ link: file("/w/app.ts"), source });
  assert.equal(opened()[1].at(-1), "/w/app.ts");
});

test("a relative path is taken from the terminal's folder", async () => {
  const r = await handleLink({ link: file("./src/app.ts:3"), source });
  assert.equal(r, "handled");
  assert.equal(opened()[1].at(-1), "/w/src/app.ts:3");
});

test("a file whose own name ends in a number keeps it: herdr-nvim takes line and column off", async () => {
  await handleLink({ link: file("/w/log-12:30", { path: "/w/log-12:30" }), source });
  assert.equal(opened()[1].at(-1), "/w/log-12:30:1:1");
  calls = [];
  await handleLink({ link: file("/w/log-12:30:5", { path: "/w/log-12:30", line: 5 }), source });
  assert.equal(opened()[1].at(-1), "/w/log-12:30:5:1");
  calls = [];
  await handleLink({ link: file("/w/log-12:30:5:7", { path: "/w/log-12:30", line: 5, column: 7 }), source });
  assert.equal(opened()[1].at(-1), "/w/log-12:30:5:7");
});

test("when Herdr's path doesn't exist, the text without its place is tried", async () => {
  for (const path of ["/w/gone.ts", null]) {
    calls = [];
    const r = await handleLink({ link: file("src/app.ts:3:4", { path, line: 9 }), source });
    assert.equal(r, "handled");
    assert.equal(opened()[1].at(-1), "/w/src/app.ts:3:4");
  }
});

test("last, the whole text is tried as a file name, without line and column", async () => {
  const r = await handleLink({ link: file("log-12:30", { path: "/w/log", line: 12, column: 30 }), source });
  assert.equal(r, "handled");
  assert.equal(opened()[1].at(-1), "/w/log-12:30:1:1");
});

test("Herdr's path is preferred when it exists", async () => {
  await handleLink({ link: file("app.ts:3", { path: "/w/src/app.ts", line: 3 }), source });
  assert.equal(opened()[1].at(-1), "/w/src/app.ts:3");
  assert.deepEqual(calls.filter(([p]) => p === "test").map(([, a]) => a[1]), ["/w/src/app.ts"]);
});

test("a missing file, a folder or a binary is passed on without touching nvim", async () => {
  assert.equal(await handleLink({ link: file("/w/missing.ts:1"), source }), "pass");
  assert.equal(await handleLink({ link: file("/w/src"), source }), "pass", "a folder is not a file");
  assert.equal(await handleLink({ link: file("/w/photo.png"), source }), "pass");
  assert.equal(await handleLink({ link: file("/w/readme.pdf"), source }), "pass");
  assert.equal(await handleLink({ link: file("/w/app.ts:1", { path: "/w/gone.zip" }), source }), "pass", "Herdr's path is a binary");
  assert.equal(await handleLink({ link: file("/w/photo.png:3", { path: "/w/gone.ts" }), source }), "pass", "the text names a binary");
  assert.equal(opened(), undefined);
});

test("when nvim fails, the person is told why and the link is still handled", async () => {
  openCode = 1;
  const r = await handleLink({ link: file("/w/app.ts:5"), source });
  assert.equal(r, "handled");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
});

test("a link in a remote terminal is looked for there, and opens in its tab's nvim", async () => {
  const far = { ...source, tab: "duat/t1", space: "duat/s1", machine: "duat" };
  const forms = {
    "src/app.ts:3:4": "/w/src/app.ts:3:4",
    "~/app.ts:42": "/w/app.ts:42",
    "file:///w/src/app.ts": "/w/src/app.ts",
    "file://duat/w/log-12%3A30": "/w/log-12:30:1:1",
  };
  for (const [raw, target] of Object.entries(forms)) {
    ran = [];
    calls = [];
    assert.equal(await handleLink({ link: file(raw, { path: null }), source: far }), "handled");
    assert.deepEqual(ran, [`herdr-nvim.open:duat/t1:${encodeURIComponent(target)}`], raw);
    assert.ok(calls.every(([, , on]) => on === "duat"), raw);
    assert.equal(opened(), undefined);
  }
  assert.equal(await handleLink({ link: file("/w/missing.ts", { path: null }), source: far }), "pass");
});
