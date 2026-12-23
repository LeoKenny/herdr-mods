// mods/kanban/main.js: what is typed on the board is never lost and never overwrites a change made
// meanwhile. And sessions.js: what a session's row says.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const board = load(mod("kanban", "board.js"), ["args", "address", "linkState", "keyOf", "STATES"]);
const notes = [];
const { Kanban } = load(mod("kanban", "main.js"), ["Kanban"], {
  View: class {}, ...board, notify: (n) => notes.push(n), acceptsNow: () => false, noteFor: () => null,
  settings: () => null, spaces: () => [], activeSpace: () => null, setTimeout,
});

function view(card) {
  const v = Object.create(Kanban.prototype);
  const log = { changes: [], clipboard: null };
  Object.assign(v, { board: { cards: [card] }, space: { id: "sp1" }, openId: card.id, handle: { focus() {} }, opening: new Set(), held: new Set(),
    change: (a) => log.changes.push([...a]), load() {} });
  const cx = { notify() {}, spawn() {}, write_to_clipboard: (text) => (log.clipboard = text) };
  const edit = (key, from, value) => { v.edit = { key, from, id: card.id, state: { value: () => value, release() {} } }; };
  return { v, cx, log, edit };
}
const card = (more) => ({ id: 1, title: "Title", description: "old", project: null, checklist: [{ text: "a" }, { text: "b" }], ...more });

test("an edit is saved when what it began from is still there", () => {
  const { v, cx, log, edit } = view(card());
  edit("desc", "old", "mine");
  v.finishEdit(cx);
  assert.deepEqual(log.changes, [["edit", "1", "--desc=mine "]]);
  edit("project", "", "/w");
  v.finishEdit(cx);
  assert.equal(log.changes.length, 2);
  assert.equal(log.clipboard, null);
});

test("a description that an agent changed meanwhile isn't overwritten, and the typed text is kept", () => {
  const { v, cx, log, edit } = view(card({ description: "the agent's" }));
  notes.length = 0;
  edit("desc", "old", "mine");
  v.finishEdit(cx);
  assert.deepEqual(log.changes, []);
  assert.equal(log.clipboard, "mine");
  assert.equal(notes.length, 1);
});

test("a step that moved is found by its text; one that is gone changes no other", () => {
  const moved = view(card({ checklist: [{ text: "new" }, { text: "a" }, { text: "b" }] }));
  moved.edit("step-2", "b", "b2");
  moved.v.finishEdit(moved.cx);
  assert.deepEqual(moved.log.changes, [["step", "1", "edit", "3", "--", "b2 "]]);
  const gone = view(card({ checklist: [{ text: "x" }, { text: "y" }] }));
  gone.edit("step-2", "b", "b2");
  gone.v.finishEdit(gone.cx);
  assert.deepEqual([gone.log.changes, gone.log.clipboard], [[], "b2"]);
});

test("a session given to one card leaves the edit of another one open", () => {
  const { v, cx, log, edit } = view(card());
  edit("desc", "old", "half a sen");
  v.give(7, { kind: "new" }, cx);
  assert.ok(v.edit);
  v.give(1, { kind: "new" }, cx);
  assert.equal(v.edit, null, "its agent has to read it");
  assert.equal(log.changes.length, 1);
});

test("a session that works in no tab isn't closed", () => {
  const { rowState } = load(mod("kanban", "sessions.js"), ["rowState"], {
    ...board, agents: () => [], terminals: () => [{ address: "duat/t7", status: "working" }],
  });
  assert.equal(rowState({ space: { machine: "duat" } }, { terminal: "t7", linked: "2026-01-01" }), "working");
  assert.equal(rowState({ space: { machine: "duat" } }, { terminal: "t8", linked: "2026-01-01" }), "closed");
});
