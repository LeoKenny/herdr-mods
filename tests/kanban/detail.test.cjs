// mods/kanban/detail.js: the sessions that the open card lists, in each column.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const { COLUMNS, STATES, helperTree, canPlan, address, branchOf, stateOn } = load(mod("kanban", "board.js"),
  ["COLUMNS", "STATES", "helperTree", "canPlan", "address", "branchOf", "stateOn"]);

// An element that only keeps its id and its children.
function el(id) {
  const node = new Proxy({ key: id, kids: [] }, {
    get: (o, name) => (name in o ? o[name]
      : name === "id" ? (key) => ((o.key = key), node)
      : name === "child" ? (c) => (o.kids.push(c), node)
      : name === "children" ? (c) => (o.kids.push(...c), node)
      : name === "when" ? (yes, f) => (yes && f(node), node)
      : () => node),
  });
  return node;
}
const ids = (nodes) => nodes.flatMap((n) => (n?.kids ? [n.key, ...ids(n.kids)] : [])).filter(Boolean);

const part = (_t, o) => el(o.id);
const { sessions } = load(mod("kanban", "detail.js"), ["sessions"], {
  COLUMNS, STATES, helperTree, canPlan, address, branchOf, stateOn,
  div: () => el(), v_flex: () => el(), h_flex: () => el(), icon: () => el(), button: part, iconButton: part,
  setupChip: () => el(), runningList: () => el(), terminals: () => [], panes: () => [], quickAllowed: () => true,
});

const view = { space: {}, board: {}, sessionState: (c) => (c.session ? "idle" : null), linkState: () => "idle" };
const shown = (column, more) => ids(sessions(view, {}, { id: 1, column, ...more }));
const main = { id: "m", terminal: "t1" }, helper = { id: "h", terminal: "t2", parent: "t1" };

for (const { id: column } of COLUMNS) {
  test(`the sessions of an open card in ${column}`, () => {
    const done = column === "done";
    for (const session of [main, null]) {
      const got = shown(column, { session, helpers: [helper] });
      assert.ok(got.includes("kb-helper-h") && got.includes("kb-helper-go-h") && got.includes("kb-helper-unlink-h"), got.join());
      assert.equal(got.includes("kb-session-go"), !!session);
      assert.equal(got.includes("kb-helper-main-h"), !done);
      assert.equal(got.includes("kb-link"), !done); // without a main one, it links that
    }
  });
}

test("a card in Done without a session lists nothing", () => {
  assert.deepEqual([...shown("done", { session: null, helpers: [] })], []);
});
