// mods/kanban/tabs.js: the board's tab is kept first in its space.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

// A space with these tabs; "k" holds the board. `apply` does what Herdr does with a move.
function herdr(tabs, { machine = null, layout = "ready" } = {}) {
  const space = { id: "sp1", machine, tabs: tabs.map((id) => ({ id })) };
  const app = { space, layout, now: 1_000_000, moves: [] };
  app.order = (...ids) => { space.tabs = ids.map((id) => ({ id })); };
  app.apply = () => {
    const { id, index } = app.moves.at(-1)[1];
    const rest = space.tabs.filter((x) => x.id !== id);
    rest.splice(index - 1, 0, { id });
    space.tabs = rest;
  };
  const { keepFirst } = load(mod("kanban", "tabs.js"), ["keepFirst"], {
    spaces: () => [space],
    panes: () => space.tabs.map((x) => ({ tab: x.id, pane: `p-${x.id}`, ...(x.id === "k" ? { mod: "kanban" } : {}) })),
    machines: () => [{ name: null, layout: "ready" }, { name: "far", layout: app.layout }],
    run: (...command) => app.moves.push(JSON.parse(JSON.stringify(command))),
    notify: () => {},
    backTo: () => null,
    Date: { now: () => app.now },
  });
  app.keep = () => keepFirst([space]);
  return app;
}
const ids = (app) => app.space.tabs.map((x) => x.id);

test("a board behind sessions is moved first, and only its tab is touched", () => {
  const app = herdr(["a", "b", "k", "c"]);
  app.keep();
  assert.deepEqual(app.moves, [["tab.move", { id: "k", index: 1 }]]);
  app.apply();
  assert.deepEqual(ids(app), ["k", "a", "b", "c"]);
  app.keep();
  assert.equal(app.moves.length, 1);
});

test("nothing moves when the board is first, or when there is none", () => {
  for (const tabs of [["k", "a"], ["k"], ["a", "b"], []]) {
    const app = herdr(tabs);
    app.keep();
    assert.deepEqual(app.moves, [], tabs.join());
  }
});

test("the move isn't repeated while Herdr applies it, but is tried again later", () => {
  const app = herdr(["a", "k"]);
  app.keep();
  app.now += 200;
  app.keep();
  assert.equal(app.moves.length, 1);
  app.now += 5_000;
  app.keep();
  assert.equal(app.moves.length, 2);
});

test("a tab dragged before the board goes back at once, also the second time", () => {
  const app = herdr(["k", "a"]);
  for (const n of [1, 2]) {
    app.order("a", "k");
    app.keep();
    assert.equal(app.moves.length, n);
    app.apply();
    app.keep();
    app.now += 200;
  }
});

test("a machine that doesn't answer is left alone until it is back", () => {
  const app = herdr(["a", "k"], { machine: "far", layout: "unavailable" });
  app.keep();
  assert.equal(app.moves.length, 0);
  app.layout = "ready";
  app.keep();
  assert.equal(app.moves.length, 1);
});
