// mods/kanban/requests.js: what the Kanban agent asks of Herdr, and when it is refused with the choices.
// The kanban command, Herdr and the sessions are stand-ins.

const { test } = require("node:test");
const assert = require("node:assert");
const { load, mod } = require("../support/load.cjs");

const NAMES = ["args", "localId", "canPlan", "keyOf", "STATES", "columnName", "sessionState", "sameFolder", "startAs", "mergeHow", "mergesElsewhere", "refusal", "placeOf", "ticksAtFirst", "setupText", "unmet", "waitText", "quickPending"];
const board = load(mod("kanban", "board.js"), NAMES);
const plain = (x) => JSON.parse(JSON.stringify(x));
const at = "2026-12-22T12:00:00Z";
const card = (id, column, more = {}) => ({ id, column, title: `card ${id}`, project: "/w", checklist: [], history: [{ from: null, to: column }], session: null, ...more });
const session = (id, terminal = `t-${id}`) => ({ id, terminal, linked: at });
const worked = [{ from: null, to: "tasks" }, { from: "tasks", to: "executing" }, { from: "executing", to: "review" }, { from: "review", to: "tasks" }];

const start = (c, state, options = {}, busy = null, repo = true) => plain(board.startAs(c, state, busy, repo, options));
const refused = (c, state, options, busy, repo) => {
  try { board.startAs(c, state, busy ?? null, repo ?? true, options); } catch (e) { return [e.code, e.message]; }
  return assert.fail("not refused");
};

test("start: a new session, unless the card was worked on; --new and --own say otherwise", () => {
  const planned = card(1, "tasks", { session: session("a") }), again = card(2, "tasks", { session: session("a"), history: worked });
  assert.equal(start(card(1, "tasks"), null).kind, "new");
  assert.equal(start(planned, "idle").kind, "new");
  assert.equal(start(planned, "closed", { own: true }).kind, "own");
  assert.equal(start(again, "closed").kind, "own");
  assert.equal(start(again, "idle", { fresh: true }).kind, "new");
  assert.equal(start({ ...again, session: session(null) }, "closed").kind, "new", "nothing to resume");
  assert.equal(start(card(3, "executing", { session: session("a") }), "closed").kind, "own");
  assert.equal(start(card(3, "executing", { session: session("a") }), "idle").kind, "own");
});

test("start: refused, with the choices, when the user has to choose", () => {
  const busy = card(9, "executing");
  const again = card(1, "tasks", { session: session("a"), history: worked });
  assert.match(refused(again, "idle", {}, busy)[1], /#9.*--worktree.*--same-folder/s);
  assert.equal(start(card(1, "tasks"), null, {}, busy).kind, "new", "in a repository a new session has its own worktree");
  assert.doesNotMatch(refused(card(1, "tasks"), null, {}, busy, false)[1], /--worktree/);
  assert.deepEqual(start(card(1, "tasks"), null, { worktree: true }, busy), { kind: "new", worktree: true });
  assert.deepEqual(start(card(1, "tasks"), null, { same: true }, busy), { kind: "new", worktree: false });
  assert.match(refused(card(1, "tasks", { session: session("a") }), "blocked")[1], /--new/);
  assert.equal(start(card(1, "tasks", { session: session("a") }), "blocked", { fresh: true }).kind, "new");
  assert.equal(refused(card(1, "executing", { session: session("a") }), "working")[0], "running");
  assert.equal(refused(card(1, "tasks"), null, { own: true })[0], "no-session");
  assert.equal(refused(card(1, "tasks"), null, { worktree: true }, null, false)[0], "no-git");
  assert.equal(refused(card(1, "done"), null)[0], "wrong-column");
});

test("start: accepted work is merged by a new session when its own sits in a worktree", () => {
  const merging = (s) => card(1, "executing", { merging: "not merged", history: worked, session: { ...session("a"), ...s } });
  assert.equal(start(merging({ worktree: "card-1" }), "closed").kind, "new");
  assert.equal(start(merging({ worktree: "card-1" }), "idle").kind, "new");
  assert.equal(start(merging({ cwd: "/w" }), "closed").kind, "own");
  assert.match(refused(merging({ worktree: "card-1" }), "idle", { own: true })[1], /sits in a worktree/);
});

test("a card goes back to its place", () => {
  const cards = [card(1, "tasks"), card(2, "ideas"), card(3, "tasks", { feedback: "again" }), card(4, "tasks")];
  assert.deepEqual(plain(board.placeOf(cards, cards[2])), { column: "tasks", before: 4, note: "again" });
  assert.equal(board.placeOf(cards, cards[3]).before, null);
});

test("the Kanban agent's own conversation isn't ticked", () => {
  const rows = [{ id: "a", started: true, agent: true }, { id: "b", started: true }];
  assert.deepEqual([...board.ticksAtFirst(card(1, "done"), rows, () => "closed")], ["b"]);
});

const SETUP = '--setup={"model":"opus"}';

// Runs one request to its answer. `cards` is the board; `more` replaces stand-ins.
async function ask(request, cards, more = {}) {
  const log = [], answers = [];
  let next = { id: "r1", space: "sp1", options: {}, ...request };
  const find = (id) => cards.find((c) => c.id === Number(id));
  const kanban = async (_space, a) => (a[0] === "ls" ? { cards: plain(cards) } : plain(find(a[1])));
  const globals = {
    ...board, kanban, agents: () => more.agents ?? [], terminals: () => [], checking: () => false,
    machines: () => [{ name: null, layout: "ready" }], spaces: () => more.spaces ?? [{ id: "sp1", machine: null }],
    runOn: async (_m, a) => {
      if (a[0] === "answer") return void answers.push(JSON.parse(a[2].slice("--data=".length)));
      const request = next; next = null;
      return { request, agent: true };
    },
    change: async (_space, a) => {
      log.push(a.join(" ").trim());
      if (a[0] === "move") {
        const c = find(a[1]);
        c.history.push({ from: c.column, to: a[2] });
        c.column = a[2];
        if (a.includes("--queue") || a.includes("--quick") || c.quick) c.queued = { now: false, starting: null };
        return plain(c);
      }
      return {};
    },
    giveSession: async (_s, c, how) => { log.push(`session ${c.id} ${c.column} ${how.kind}${how.worktree ? " worktree" : ""}`); },
    acceptCard: async (_s, id, mode, by) => { log.push(`accept ${mode ?? ""} ${by}`); return plain(find(id)); },
    isRepository: async () => true, setupFor: () => ({}), setupOf: () => ({ model: "opus" }), quickSetup: () => ({ look: {}, work: {} }), loadSessions: async () => more.rows ?? [], rowState: () => "closed",
    eraseTicked: async (_s, _c, _rows, ticked) => { log.push(`erase ${[...ticked].join()}`); return { erased: [...ticked], failed: more.failed ?? [] }; },
    ...more.globals,
  };
  const { serveRequests } = load(mod("kanban", "requests.js"), ["serveRequests"], globals);
  const work = [], cx = { spawn: (run) => { work.push(run(cx)); }, sleep: async () => {} };
  serveRequests(cx);
  serveRequests(cx); // a second view changes nothing
  while (work.length) await work.shift();
  assert.equal(answers.length, 1);
  return { log, answer: answers[0] };
}

test("start moves the card and opens its session, in the agent's name", async () => {
  const { log, answer } = await ask({ action: "start", card: 1 }, [card(1, "tasks")]);
  assert.deepEqual(log, [`move 1 executing ${SETUP} --by=agent`, "session 1 executing new"]);
  assert.match(answer.text, /new session/);
});

test("a start that fails puts the card back where it was", async () => {
  const globals = { giveSession: async () => { throw new Error("Claude didn't start."); } };
  const { log, answer } = await ask({ action: "start", card: 1 }, [card(1, "tasks"), card(2, "tasks")], { globals });
  assert.deepEqual(log, [`move 1 executing ${SETUP} --by=agent`, "move 1 tasks --before=2 --undo --by=agent"]);
  assert.match(answer.error.message, /didn't start\. Card #1 is back in Tasks/);
});

test("with another card in the folder nothing moves until the choice is made", async () => {
  const cards = () => [card(1, "tasks"), card(2, "executing", { session: session("x") })];
  const globals = { isRepository: async () => false };
  const first = await ask({ action: "start", card: 1 }, cards(), { globals });
  assert.deepEqual([first.log, first.answer.error.code], [[], "choose"]);
  const second = await ask({ action: "start", card: 1, options: { worktree: true } }, cards());
  assert.deepEqual(second.log, [`move 1 executing ${SETUP} --by=agent`, "session 1 executing new worktree"]);
});

test("plan and resume", async () => {
  assert.deepEqual((await ask({ action: "plan", card: 1 }, [card(1, "ideas")])).log, ["session 1 ideas new"]);
  assert.deepEqual((await ask({ action: "plan", card: 1 }, [card(1, "ideas", { session: session("a") })])).log, ["session 1 ideas own"]);
  const open = { agents: [{ address: "t-a", status: "idle" }] };
  assert.equal((await ask({ action: "plan", card: 1 }, [card(1, "ideas", { session: session("a") })], open)).answer.error.code, "running");
  assert.equal((await ask({ action: "plan", card: 1 }, [card(1, "review")])).answer.error.code, "wrong-column");
  assert.deepEqual((await ask({ action: "resume", card: 1 }, [card(1, "review", { session: session("a") })])).log, ["session 1 review own"]);
  assert.equal((await ask({ action: "resume", card: 1 }, [card(1, "review", { session: session("a") })], open)).answer.error.code, "running");
  assert.equal((await ask({ action: "resume", card: 1 }, [card(1, "review")])).answer.error.code, "no-session");
});

test("accept: done, back to its session to be merged, or a choice", async () => {
  assert.deepEqual((await ask({ action: "accept", card: 1, options: { mode: "just" } }, [card(1, "done")])).log, ["accept just agent"]);
  const merging = card(1, "executing", { merging: "feat isn't merged into main", session: session("a") });
  const back = await ask({ action: "accept", card: 1 }, [merging]);
  assert.deepEqual(back.log, ["accept  agent", "session 1 executing own"]);
  assert.match(back.answer.text, /isn't merged/);
  const isolated = card(1, "executing", { merging: "feat isn't merged into main", session: { ...session("a"), worktree: "card-1" } });
  const other = await ask({ action: "accept", card: 1 }, [isolated]);
  assert.deepEqual(other.log, ["accept  agent", "session 1 executing new"]);
  assert.match(other.answer.text, /merged in a new session/);
  assert.match((await ask({ action: "resume", card: 1 }, [isolated])).answer.text, /A new session does it/);
  const globals = { acceptCard: async () => { throw Object.assign(new Error("no"), { code: "no-branch" }); } };
  assert.match((await ask({ action: "accept", card: 1 }, [card(1, "review")], { globals })).answer.error.message, /--check.*--just/);
});

test("delete erases what the board ticks, and keeps the card when a session stays", async () => {
  const rows = [{ id: "a", started: true }, { id: "b", started: false }];
  const good = await ask({ action: "rm", card: 1 }, [card(1, "done")], { rows });
  assert.deepEqual(good.log, ["erase a", "rm 1"]);
  assert.match(good.answer.text, /Erased sessions: 1, kept: 1/);
  const bad = await ask({ action: "rm", card: 1 }, [card(1, "done")], { rows, failed: [{ session: "a", reason: "Claude is still running" }] });
  assert.deepEqual([bad.log, bad.answer.error.code], [["erase a"], "not-erased"]);
});

test("a space that isn't open, and a machine that fails, are answered", async () => {
  const { answer } = await ask({ action: "plan", card: 1, space: "sp2" }, []);
  assert.equal(answer.error.code, "no-space");
});

test("start: a card that waits for others is queued, and --now starts it", async () => {
  const cards = () => [card(1, "tasks", { needs: [{ id: 2, when: "done" }] }), card(2, "review")];
  const queued = await ask({ action: "start", card: 1 }, cards());
  assert.deepEqual(queued.log, [`move 1 executing --queue ${SETUP} --by=agent`]);
  assert.match(queued.answer.text, /Waits for #2.*start 1 --now/s);
  const now = await ask({ action: "start", card: 1, options: { now: true } }, cards());
  assert.deepEqual(now.log, [`move 1 executing --now ${SETUP} --by=agent`, "session 1 executing new"]);
  const free = await ask({ action: "start", card: 1 }, [card(1, "tasks", { needs: [{ id: 2, when: "review" }] }), card(2, "review")]);
  assert.deepEqual(free.log, [`move 1 executing ${SETUP} --by=agent`, "session 1 executing new"]);
});

test("just-do moves an idea, and the command starts its sessions", async () => {
  const { log, answer } = await ask({ action: "just-do", card: 1 }, [card(1, "ideas")]);
  assert.deepEqual(log, ['move 1 executing --quick --setup={"look":{},"work":{}} --by=agent']);
  assert.match(answer.text, /looks into it/);
  assert.equal((await ask({ action: "just-do", card: 1 }, [card(1, "tasks")])).answer.error.code, "wrong-column");
  const again = await ask({ action: "start", card: 1 }, [card(1, "stuck", { quick: { phase: "look", started: false } })], { globals: { giveSession: async () => assert.fail("the command starts it") } });
  assert.deepEqual(again.log, [`move 1 executing ${SETUP} --by=agent`]);
});
