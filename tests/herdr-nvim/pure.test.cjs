// herdr-nvim's pure parts: the sync rule that opens and closes the tab's nvim
// with the panel, and the machine prefix helpers for remote spaces.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const rule = load(mod("herdr-nvim", "sync-rule.js"), ["wanted"]);
const lib = load(mod("herdr-nvim", "lib.js"), ["machineOf", "bare", "place", "bin"], {
  appHome: () => "/h",
  exec: async () => ({ code: 0 }),
  focused: () => null,
  notify: () => {},
  openCard: () => {},
});

const tab = (t, extra = {}) => ({ tab: t, files: false, other: false, nvim: true, ...extra });
const native = { native: true, local: true, kept: false, hidByTreeKey: false };

test("first look: the panel follows the tab's nvim", () => {
  assert.deepEqual(rule.wanted(tab("t1"), null, native), { panel: "show" });
  assert.deepEqual(rule.wanted(tab("t1", { nvim: false }), null, native), { panel: null });
});

test("Files opened on the same tab: the tab's nvim follows it", () => {
  const r = rule.wanted(tab("t1", { files: true }), tab("t1"), native);
  assert.deepEqual(r, { kept: false, nvim: true });
});

test("a tab switch shows or hides the panel to match that tab", () => {
  assert.deepEqual(rule.wanted(tab("t2"), tab("t1", { files: true }), native), { panel: "show" });
  assert.deepEqual(rule.wanted(tab("t2", { files: true }), tab("t1"), { ...native, native: false }), { panel: "hide" });
});

test("hiding Files by the tree's key keeps the tab's nvim", () => {
  const r = rule.wanted(tab("t1"), tab("t1", { files: true }), { ...native, hidByTreeKey: true });
  assert.deepEqual(r, { kept: true });
});

test("nvim closing on the same tab clears its mark and lets the panel follow", () => {
  const r = rule.wanted(tab("t1", { nvim: false }), tab("t1"), native);
  assert.deepEqual(r, { kept: false, panel: null });
});

test("nothing changed: nothing to do", () => {
  assert.deepEqual(rule.wanted(tab("t1"), tab("t1"), native), {});
});

test("a machine prefix marks a remote id; the bare part is what that machine knows", () => {
  assert.equal(lib.machineOf("duat/s1"), "duat");
  assert.equal(lib.machineOf("s1"), null);
  assert.equal(lib.bare("duat/t3"), "t3");
  assert.equal(lib.bare("t3"), "t3");
});

test("the place of a focused tab: its space, tab and folder, or nothing without a tab", () => {
  assert.deepEqual(lib.place({ space: "s1", tab: "t1", terminal: "p/1", cwd: "/w" }), {
    space: "s1", tab: "t1", terminal: "p/1", cwd: "/w",
  });
  assert.deepEqual(lib.place({ space: "s1", tab: "t1" }), { space: "s1", tab: "t1", terminal: null, cwd: null });
  assert.equal(lib.place({}), null);
});

test("the helper is the wrapper under the app's mods folder", () => {
  assert.equal(lib.bin(), "/h/mods/herdr-nvim/bin/herdr-nvim");
});
