// nvim-links: which terminal links open in herdr-nvim, at which line, and which
// are passed on to the next handler.

const { test, beforeEach } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const existing = new Set(["/w/app.ts", "/w/src/app.ts", "/w/photo.png", "/w/readme.pdf", "/w/log-12:30"]);
let calls = [];
let notes = [];
let openCode = 0;

const { handleLink } = load(mod("nvim-links", "link.js"), ["handleLink"], {
  appHome: () => "/home/u/.config/herdr-app",
  notify: (n) => notes.push(n),
  exec: async (program, args) => {
    calls.push([program, args]);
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
});

test("only file links in a local terminal are taken", async () => {
  assert.equal(await handleLink({ link: { kind: "url", raw: "https://x" }, source }), "pass");
  assert.equal(await handleLink({ link: file("/w/app.ts"), source: { ...source, machine: "duat" } }), "pass");
  assert.equal(await handleLink({ link: file("/w/app.ts"), source: { cwd: "/w" } }), "pass", "no tab");
});

test("an absolute file opens at the line the link gives, in its tab and space", async () => {
  const r = await handleLink({ link: file("/w/app.ts:42", { path: "/w/app.ts", line: 42 }), source });
  assert.equal(r, "handled");
  assert.deepEqual(opened()[1], ["open", "--tab", "t1", "--space", "s1", "/w/app.ts:42"]);
});

test("each line form in the text is read: :42, :42:7, (42,7), #L42", async () => {
  for (const raw of ["/w/app.ts:42", "/w/app.ts:42:7", "/w/app.ts(42,7)", "/w/app.ts#L42", "/w/app.ts#L42-L50"]) {
    calls = [];
    await handleLink({ link: file(raw), source });
    assert.equal(opened()[1].at(-1), "/w/app.ts:42", raw);
  }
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
});

test("a missing file, a folder or a binary is passed on without touching nvim", async () => {
  assert.equal(await handleLink({ link: file("/w/missing.ts:1"), source }), "pass");
  assert.equal(await handleLink({ link: file("/w/src"), source }), "pass", "a folder is not a file");
  assert.equal(await handleLink({ link: file("/w/photo.png"), source }), "pass");
  assert.equal(await handleLink({ link: file("/w/readme.pdf"), source }), "pass");
  assert.equal(opened(), undefined);
});

test("when nvim fails, the person is told why and the link is still handled", async () => {
  openCode = 1;
  const r = await handleLink({ link: file("/w/app.ts:5"), source });
  assert.equal(r, "handled");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
});
