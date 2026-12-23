// session-bar's helpers: the model name, the window size, the folder name and
// the git status parser. Pure, so it runs without the app.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const B = load(
  mod("session-bar", "main.js"),
  ["modelName", "windowLabel", "folderName", "parseStatus", "isClaude", "NAME", "ICON"],
  {
    View: class {},
    div: () => ({}), svg: () => ({}), v_flex: () => ({}), h_flex: () => ({}),
    spaces: () => [], panes: () => [], focused: () => null, exec: async () => ({}),
    readTextFile: async () => "", watchFolder: async () => {}, theme: () => ({}),
    home: () => "/home/u", layout: () => ({}), props: () => ({}), run: () => {},
    notify: () => {}, openOverlay: () => {}, closeOverlay: () => {}, setShared: () => {},
  },
);

test("the model id reads as a name: claude-opus-4-8[1m] is Opus 4.8", () => {
  assert.equal(B.modelName("claude-opus-4-8[1m]"), "Opus 4.8");
  assert.equal(B.modelName("claude-sonnet-5"), "Sonnet 5");
  assert.equal(B.modelName("gpt-4"), "gpt-4", "anything else as given");
  assert.equal(B.modelName(null), "");
});

test("the context window reads as k or M", () => {
  assert.equal(B.windowLabel(200000), "200k");
  assert.equal(B.windowLabel(1000000), "1M");
  assert.equal(B.windowLabel(1500000), "1.5M");
  assert.equal(B.windowLabel(null), null);
});

test("the folder name is the last part of the path, ~ for home, / for the root", () => {
  assert.equal(B.folderName("/home/u/projects/x/"), "x");
  assert.equal(B.folderName("/home/u"), "~");
  assert.equal(B.folderName("/"), "/");
  assert.equal(B.folderName(null), null);
});

test("git status: branch, upstream, ahead and behind, and each kind of change", () => {
  const out = [
    "## main...origin/main [ahead 2, behind 1]",
    " M a.js",
    "M  b.js",
    "?? c.txt",
    "UU d.js",
    "A  e.js",
  ].join("\0") + "\0";
  const g = B.parseStatus(out);
  assert.equal(g.branch, "main");
  assert.equal(g.upstream, "origin/main");
  assert.equal(g.ahead, 2);
  assert.equal(g.behind, 1);
  assert.equal(g.changed, 5);
  assert.equal(g.untracked, 1);
  assert.equal(g.conflicts, 1);
  assert.equal(g.staged, 2);
});

test("a detached HEAD is shown as detached", () => {
  assert.equal(B.parseStatus("## HEAD (no branch)\0").branch, "detached");
});

test("Claude panes are recognised by their app or program", () => {
  assert.equal(B.isClaude({ app: "claude-code" }), true);
  assert.equal(B.isClaude({ program: { key: "claude" } }), true);
  assert.equal(B.isClaude({ app: "pi" }), false);
  assert.equal(B.isClaude(null), false);
});

test("a rename is one change, whatever its old name looks like", () => {
  for (const old of ["AUTHORS", "README.md", "?? x"]) {
    const g = B.parseStatus(`## main\0R  new.md\0${old}\0 M other.md\0`);
    assert.deepEqual([g.changed, g.staged, g.untracked, g.conflicts], [2, 1, 0, 0], old);
  }
});
