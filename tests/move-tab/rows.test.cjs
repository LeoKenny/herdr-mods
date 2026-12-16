// Which spaces move-tab offers for a tab: same machine only, never the tab's own
// space, plus "New space" last, and the type-to-filter.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const SPACES = [
  { id: "s1", name: "Work", machine: null, tabs: [{ id: "t1", name: "api", named: true }, { id: "t2", name: "notes", named: false }] },
  { id: "s2", name: "Side", machine: null, tabs: [{ id: "t3", name: "music", named: true }] },
  { id: "s3", name: "Remote box", machine: "duat", tabs: [] },
];
let focus = { tab: "t2" };
let target = undefined;

const { MoveTab } = load(
  mod("move-tab", "main.js"),
  ["MoveTab"],
  {
    View: class {},
    InputState: { new: () => ({ on() {}, focus() {}, value: () => "" }) },
    Input: {},
    v_flex: () => ({}),
    h_flex: () => ({}),
    div: () => ({}),
    spaces: () => SPACES,
    focused: () => focus,
    props: () => (target ? { target } : {}),
    run: () => {},
    exec: async () => ({ code: 0, stdout: "", stderr: "" }),
    home: () => "/home/u",
    theme: () => ({}),
    closeOverlay: () => {},
    notify: () => {},
  },
);

function view(filter = "") {
  const v = new MoveTab();
  v.init({}, { focus_handle: () => ({}), timer: { after() {} } });
  v.filter = filter;
  return v;
}

const ids = (rows) => rows.map((r) => (r.kind === "new" ? "new" : r.space.id));

test("the tab's own space and other machines are left out; New space comes last", () => {
  focus = { tab: "t2" };
  target = undefined;
  assert.deepEqual(ids(view().rows()), ["s2", "new"]);
});

test("the filter is a case-insensitive match on the space name", () => {
  assert.deepEqual(ids(view("SID").rows()), ["s2", "new"]);
  assert.deepEqual(ids(view("zzz").rows()), ["new"]);
});

test("a target given in the props wins over the focused tab", () => {
  target = { id: "t3" };
  try {
    assert.deepEqual(ids(view().rows()), ["s1", "new"]);
  } finally {
    target = undefined;
  }
});

test("with no tab to move, there are no rows", () => {
  focus = { tab: "gone" };
  try {
    assert.deepEqual(view().rows(), []);
  } finally {
    focus = { tab: "t2" };
  }
});
