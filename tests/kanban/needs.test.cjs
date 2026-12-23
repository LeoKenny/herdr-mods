// mods/kanban/board.js: cards that wait for others, as the board shows them. The rules and texts that
// the command has too are compared with it.

const { test } = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { load, mod } = require("../support/load.cjs");

const NAMES = ["args", "finishedFor", "needsOf", "unmet", "waitText", "needsLine", "acceptAfter", "holdsUp", "canNeed", "workedBefore", "workTask", "setupText", "worktreeName", "sameFolder", "place", "claudeArgv"];
const b = load(mod("kanban", "board.js"), NAMES);
const plain = (x) => JSON.parse(JSON.stringify(x));
const card = (id, column, more = {}) => ({ id, column, title: `card ${id}`, description: "", project: "/w", checklist: [], history: [{ from: null, to: column }], session: null, needs: [], ...more });
const needs = (...list) => ({ needs: list.map((n) => (typeof n === "number" ? { id: n, when: "done" } : n)) });
const ids = (cards) => plain(cards.map((c) => c.id));

test("what it still waits for", () => {
  const cards = [card(1, "review"), card(2, "done"), card(3, "executing", { merging: "not merged" }), card(4, "tasks", needs(1, 2, 3, 9))];
  assert.deepEqual(ids(b.unmet(cards, cards[3])), [1, 3], "a card that is gone isn't waited for");
  const early = card(5, "tasks", needs({ id: 1, when: "review" }, { id: 3, when: "review" }));
  assert.deepEqual(ids(b.unmet(cards, early)), []);
  assert.deepEqual(ids(b.unmet(cards, card(6, "tasks", needs({ id: 1, when: "done", met: true })))), []);
  assert.deepEqual(ids(b.unmet(cards, { ...card(7, "tasks"), needs: undefined })), [], "a card from before");
});

test("what the tile says", () => {
  const queued = { queued: { now: false, starting: null } };
  const cards = [card(1, "review"), card(2, "executing", { ...needs(1), ...queued }), card(3, "tasks", needs(1)),
    card(4, "executing", { ...needs({ id: 1, when: "review", base: true, met: true, back: true }) }), card(5, "review", needs({ id: 1, when: "review", base: true, met: true }))];
  const line = (id, all = cards) => b.needsLine(all, all.find((c) => c.id === id))?.text ?? null;
  assert.equal(line(1), null);
  assert.equal(line(2), "Waits for #1");
  assert.equal(line(3), "After #1");
  assert.equal(line(4), "#1 was sent back");
  assert.equal(line(5), "Accept #1 first");
  assert.equal(b.acceptAfter(cards, cards[4]).id, 1);
  const done = [card(1, "done"), cards[1]];
  assert.equal(line(2, done), "Starting");
  assert.equal(line(2, [...done, card(8, "stuck", { session: { id: "a" } })]), "Waits for the folder: #8 is being worked on in it");
  assert.equal(line(2, [cards[0], { ...cards[1], queued: { now: true } }]), "Starting");
});

test("what a card holds up, and what it can wait for", () => {
  const cards = [card(1, "tasks"), card(2, "tasks", needs(1)), card(3, "tasks", needs(2)), card(4, "ideas"), card(5, "done")];
  assert.deepEqual(ids(b.holdsUp(cards, cards[0])), [2]);
  assert.deepEqual(ids(b.canNeed(cards, cards[0])), [4], "2 and 3 already wait for it");
  assert.deepEqual(ids(b.canNeed(cards, cards[2])), [1, 4]);
  assert.deepEqual(ids(b.canNeed(cards, cards[2], "#4")), [4]);
});

test("a queued card isn't being worked on, and didn't start", () => {
  const queued = card(2, "executing", { queued: {}, session: { id: "s" } });
  assert.equal(b.sameFolder([card(1, "tasks"), queued], card(1, "tasks")), null);
  const moves = [{ from: null, to: "tasks" }, { from: "tasks", to: "executing", queued: true }, { from: "executing", to: "tasks" }];
  assert.equal(b.workedBefore(card(1, "tasks", { history: moves })), false);
  assert.equal(b.place([queued], 2, "tasks", null)[0].queued, null);
});

test("the arguments of the command", () => {
  assert.deepEqual(plain(b.args.move(3, "executing", null, "", false, { queue: true, setup: { model: "opus" } })), ["move", "3", "executing", "--queue", '--setup={"model":"opus"}']);
  assert.deepEqual(plain(b.args.move(3, "executing", null, "", false, { mine: true })), ["move", "3", "executing", "--no-start"]);
  assert.deepEqual(plain(b.args.need(3, 1, "review")), ["needs", "3", "add", "1", "--review"]);
  assert.deepEqual(plain(b.args.dropNeed(3, 1)), ["needs", "3", "rm", "1"]);
});

test("the command starts a session as the board does", () => {
  const ways = [[], [{ from: "tasks", to: "executing" }, { from: "executing", to: "tasks" }], [{ from: "tasks", to: "executing", queued: true }, { from: "executing", to: "tasks" }],
    [{ from: "tasks", to: "executing" }, { from: "executing", to: "stuck", undo: true }]];
  const cards = ways.map((h) => card(7, "tasks", { history: [{ from: null, to: "tasks" }, ...h] }));
  cards.push(card(7, "executing", { quick: { phase: "work" } }));
  const setups = [{}, { model: "opus", effort: "xhigh", mode: "acceptEdits" }, { model: "haiku", effort: "", mode: "manual" }];
  const code = `
import importlib.machinery, importlib.util, json, sys
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("kanban", sys.argv[1])
k = importlib.util.module_from_spec(importlib.util.spec_from_loader("kanban", loader)); loader.exec_module(k)
cards, setups = json.loads(sys.argv[2])
print(json.dumps([[k.worked_before(c) for c in cards], [k.work_task(c) for c in cards], [k.setup_text(s) for s in setups], k.worktree_name("sp12345678", 7)]))`;
  const script = path.join(__dirname, "../../services/kanban/kanban");
  const python = JSON.parse(execFileSync("python3", ["-I", "-c", code, script, JSON.stringify([cards, setups])], { encoding: "utf8" }));
  assert.deepEqual(python, plain([cards.map((c) => b.workedBefore(c)), cards.map((c) => b.workTask(c, null)), setups.map((s) => b.setupText(s)), b.worktreeName({ id: 7 }, { id: "sp12345678" })]));
});

test("waiting for the folder counts what the command counts: the space's folder, and Stuck only with a session", () => {
  const queued = card(2, "executing", { project: "/w", queued: { at: "x" } });
  const text = (more, column = "executing") => b.waitText([card(1, column, more), queued], queued, "/w");
  assert.match(text({ project: null }), /#1 is being worked on/);
  assert.equal(text({ project: "/other" }), "Starting");
  assert.equal(text({}, "stuck"), "Starting");
  assert.match(text({ session: { id: "a" } }, "stuck"), /#1/);
});
