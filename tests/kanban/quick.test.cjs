// mods/kanban/board.js: the model and effort of a card, "By task" in the settings, and "Just do it". What
// the command has too is compared with it.

const { test } = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { load, mod } = require("../support/load.cjs");

const b = load(mod("kanban", "board.js"), ["args", "setupFrom", "withSetup", "forCard", "setupText", "optionsOf", "SETUP", "STATES", "looking", "quickPending", "quickSetups",
  "canQuick", "canSecure", "stateOn", "lookTask", "claudeArgv", "LEAN", "FULL", "sameFolder", "waitText", "noteOf", "place", "workedBefore", "startHow", "startAs"]);
const plain = (x) => JSON.parse(JSON.stringify(x));
const card = (id, column, more = {}) => ({ id, column, title: `card ${id}`, description: "", project: "/w", checklist: [], history: [{ from: null, to: column }], session: null, needs: [], ...more });
const FIXED = { model: "opus", effort: "medium", mode: "" };

test("By task replaces the choice for the work once, and a later one stays", () => {
  const old = { plan: { model: "opus", effort: "high", mode: "auto" }, work: FIXED };
  assert.deepEqual(plain(b.setupFrom(old, "work")), { model: "task", effort: "task", mode: "" });
  assert.deepEqual(plain(b.setupFrom(undefined, "work")), { model: "task", effort: "task", mode: "" });
  const other = b.withSetup(old, "plan", { model: "", effort: "", mode: "" });
  assert.equal(b.setupFrom(other, "work").model, "task", "another setting was saved first");
  const fixed = b.withSetup(other, "work", FIXED);
  assert.deepEqual(plain(b.setupFrom(fixed, "work")), FIXED);
  assert.deepEqual(plain(b.setupFrom(fixed, "quick")), { model: "sonnet", effort: "medium", mode: "auto" });
  assert.equal(b.setupFrom({ plan: { model: "task" } }, "plan").model, "", "only for the work");
});

test("the setup of a card", () => {
  const byTask = { model: "task", effort: "task", mode: "auto" }, choice = { model: "haiku", effort: "low", why: "x" };
  assert.deepEqual(plain(b.forCard(byTask, { choice })), { model: "haiku", effort: "low", mode: "auto" });
  assert.deepEqual(plain(b.forCard(FIXED, { choice })), FIXED);
  assert.deepEqual(plain(b.forCard(byTask, {})), { model: "", effort: "", mode: "auto" });
  assert.equal(b.setupText(byTask), "By task · By task · Auto");
  assert.equal(b.setupText(choice), "Haiku · Low");
  assert.deepEqual(plain(b.args.choose(3, "model", "")), ["edit", "3", "--model="]);
});

test("Just do it: the button, the arguments and what the tile says", () => {
  assert.equal(b.canQuick(card(1, "ideas"), null), true);
  assert.equal(b.canQuick(card(1, "ideas"), "working"), false);
  assert.equal(b.canQuick(card(1, "tasks"), null), false);
  assert.equal(b.canQuick(card(1, "ideas", { unsure: "why" }), "closed"), false);
  assert.deepEqual(plain(b.args.move(3, "executing", null, "", false, { quick: true, hold: true, setup: { look: {} } })), ["move", "3", "executing", "--quick", "--hold", '--setup={"look":{}}']);
  const back = card(1, "ideas", { unsure: "Two buttons" });
  assert.equal(b.noteOf(back), "Two buttons");
  for (const state of ["blocked", "idle", "done", "closed"]) assert.equal(b.stateOn(back, state).text, "Needs you");
  assert.equal(b.stateOn(back, "working").text, "Working");
  assert.equal(b.stateOn(card(1, "ideas"), "idle").text, "Waiting for you");
  const look = card(1, "executing", { quick: { phase: "look" }, session: {} });
  assert.equal(b.stateOn(look, "working").text, "Looking into it");
  assert.equal(b.sameFolder([look], card(2, "tasks")), null);
  assert.equal(b.quickPending(look), true);
  assert.equal(b.quickPending(card(1, "executing", { quick: { phase: "work", started: true } })), false);
  assert.equal(b.waitText([], { ...look, queued: { hold: true } }), "Starting");
  assert.equal(b.place([back], 1, "tasks", null)[0].unsure, null);
  assert.ok(b.claudeArgv({ session: "s", setup: FIXED, look: true }).includes("--disallowedTools=Edit,Write,NotebookEdit"));
});

test("the first session doesn't do the work: it can't edit files", () => {
  const history = [{ from: "tasks", to: "executing" }, { from: "executing", to: "tasks" }];
  const planned = card(1, "tasks", { session: { id: "s", look: true } }), again = { ...planned, history };
  assert.equal(b.startHow(again).kind, "new");
  assert.equal(b.startAs(again, "idle", null, true).kind, "new");
  assert.equal(b.startAs(planned, "closed", null, true, { own: true }).kind, "own", "resumed, it has all tools");
  assert.throws(() => b.startAs(planned, "idle", null, true, { own: true }), /can't edit files/);
});

test("the command has the same settings, the same message and the same lean start", () => {
  const all = [{}, { work: FIXED }, { byTask: true, work: FIXED, quick: { model: "sonnet", effort: "", mode: "manual" } }];
  const code = `
import importlib.machinery, importlib.util, json, os, sys, tempfile
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("kanban", sys.argv[1])
k = importlib.util.module_from_spec(importlib.util.spec_from_loader("kanban", loader)); loader.exec_module(k)
out = []
with tempfile.TemporaryDirectory() as app:
    os.environ["HERDR_APP_HOME"] = app
    for saved in json.loads(sys.argv[2]):
        with open(os.path.join(app, "shared.json"), "w") as f: json.dump({"kanban.setup": saved}, f)
        out.append([k.read_setup(None), k.read_quick(None)])
print(json.dumps([out, k.look_task({"id": 7, "title": "a"}), k.LEAN, k.FULL]))`;
  const python = JSON.parse(execFileSync("python3", ["-I", "-c", code, path.join(__dirname, "../../services/kanban/kanban"), JSON.stringify(all)], { encoding: "utf8" }));
  const clean = (setup) => Object.fromEntries(Object.entries(setup).filter(([, v]) => v));
  const mine = all.map((s) => { const q = b.quickSetups(b.setupFrom(s, "quick"), b.setupFrom(s, "work")); return [clean(b.setupFrom(s, "work")), { look: clean(q.look), work: clean(q.work) }]; });
  assert.deepEqual(python, plain([mine, b.lookTask({ id: 7, title: "a" }), b.LEAN, b.FULL]));
});

test("a card can be made secure until its work begins", () => {
  for (const [column, on, off] of [["ideas", true, true], ["tasks", true, true], ["executing", false, false], ["stuck", false, true], ["review", false, false], ["done", false, false]]) {
    assert.deepEqual([b.canSecure(card(1, column)), b.canSecure(card(1, column, { secure: true }))], [on, off], column);
  }
  const history = [{ from: "tasks", to: "executing" }, { from: "executing", to: "tasks" }];
  assert.equal(b.canSecure(card(1, "tasks", { secure: true, copies: "/room", history })), false);
});
