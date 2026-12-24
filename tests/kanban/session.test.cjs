// mods/kanban/session.js: which session a card gets, and with which worktree. The kanban command, Herdr
// and the sessions are stand-ins.

const { test } = require("node:test");
const assert = require("node:assert");
const { load, mod } = require("../support/load.cjs");

const NAMES = ["args", "address", "sessionState", "sendCheck", "hcError", "awaitSend", "canPlan", "tabName", "planTask", "workTask", "lookTask", "looking", "claudeArgv", "LEAN",
  "setupFrom", "withSetup", "forCard", "quickSetups", "setupText", "worktreeName", "mergesElsewhere", "misplaced"];
const board = load(mod("kanban", "board.js"), NAMES);
const NEW = "99999999-9999-4999-8999-999999999999";
const at = "2026-12-22T12:00:00Z";
const card = (more = {}) => ({ id: 1, column: "executing", title: "Feature", project: "/w", history: [{ from: "tasks", to: "executing" }], session: null, ...more });
const isolated = { id: "old", terminal: "t1", cwd: "/w", worktree: "card-1-sp1", linked: at };
const inMain = { id: "old", terminal: "t1", cwd: "/w", worktree: null, linked: at };

// What giveSession() did: the commands, the tab it opened, and what it sent to a running session.
async function give(c, how, { running = [] } = {}) {
  const log = { kanban: [], tab: null, sent: [] };
  const terminals = [...running];
  const { giveSession } = load(mod("kanban", "session.js"), ["giveSession"], {
    ...board, Date, randomUUID: () => NEW, home: () => "/home", shared: () => null, setShared: () => {}, panes: () => [],
    agents: () => running, terminals: () => terminals,
    kanban: async (_space, a) => { log.kanban.push(a.join(" ")); if (a[0] === "secure" && c.refused) throw new Error(c.refused); return a[0] === "worktree" ? { worktree: c.secure ? null : "card-1-sp1" } : a[0] === "secure" ? { argv: ["kanban", "secure-run", "sp1", "1"] } : {}; },
    run: (_action, options) => { log.tab = JSON.parse(JSON.stringify(options)); terminals.push({ address: "t9", argv: options.argv }); },
    exec: async (program, a) => {
      if (program === "hc" && a[0] === "send") log.sent.push(a.at(-1));
      return { code: 0, stdout: program === "hc" && a[0] === "get" ? '{"status":{"state":"idle"}}' : "" };
    },
  });
  await giveSession({ id: "sp1", machine: null, folder: "/space" }, c, how, { sleep: () => new Promise((r) => setTimeout(r, 5)) });
  return log;
}
const worktreeOf = (log) => log.tab.argv.find((a) => a.startsWith("--worktree=")) ?? null;
const idle = [{ address: "t1", status: "idle" }];

test("new work gets a worktree of its own", async () => {
  const log = await give(card(), { kind: "new" });
  assert.equal(worktreeOf(log), "--worktree=card-1-sp1");
  assert.equal(log.tab.folder, "/w");
});

test("accepted work of a session in a worktree is merged by a new one in the project folder, without a worktree", async () => {
  for (const [session, running] of [[isolated, idle], [isolated, []], [{ ...isolated, worktree: null, cwd: "/w/.claude/worktrees/x" }, idle]]) {
    for (const how of [{ kind: "own" }, { kind: "new" }, { kind: "own", worktree: true }, { kind: "new", worktree: true }]) {
      const log = await give(card({ merging: "not merged", session }), how, { running });
      assert.ok(log.tab.argv.includes("--session-id") && log.tab.argv.includes(NEW), "a new conversation");
      assert.deepEqual([worktreeOf(log), log.tab.folder, log.sent], [null, "/w", []]);
      assert.ok(!log.kanban.some((a) => a.startsWith("worktree")), "none is made");
      assert.match(log.kanban.at(-1), new RegExp(`^link 1 --started --terminal=t9 --session=${NEW} --cwd=/w`));
      assert.doesNotMatch(log.kanban.at(-1), /--worktree/);
    }
  }
});

test("a session in the main checkout goes on with the merge: told where it runs, or resumed", async () => {
  const open = await give(card({ merging: "not merged", session: inMain }), { kind: "own", worktree: true }, { running: idle });
  assert.equal(open.tab, null);
  assert.equal(open.sent.length, 1);
  assert.doesNotMatch(open.sent[0], /git worktree/, "it isn't told to make one");
  const closed = await give(card({ merging: "not merged", session: inMain }), { kind: "own" });
  assert.ok(closed.tab.argv.includes("--resume") && closed.tab.argv.includes("old"));
  assert.equal(closed.tab.folder, "/w");
});

test("a session in a worktree goes on with its own work, and is only resumed while the card is stuck", async () => {
  const work = await give(card({ session: isolated }), { kind: "own" }, { running: idle });
  assert.deepEqual([work.tab, work.sent.length], [null, 1]);
  const stuck = await give(card({ column: "stuck", merging: "not merged", session: isolated }), { kind: "own" });
  assert.ok(stuck.tab.argv.includes("--resume"));
  assert.equal(stuck.tab.task, undefined);
});

test("sessions start lean, for planning and for work, unless the card has the full setup", async () => {
  for (const [column, how] of [["ideas", { kind: "new" }], ["executing", { kind: "new" }], ["executing", { kind: "own" }]]) {
    for (const full of [false, true]) {
      const { argv } = (await give(card({ column, full, session: how.kind === "own" ? inMain : null }), how)).tab;
      for (const flag of board.LEAN) assert.equal(argv.includes(flag), !full, `${column} ${how.kind} ${full}`);
    }
  }
});

test("a secure card's session starts and resumes in its container, and never outside it", async () => {
  const inside = { id: "old", terminal: "t1", cwd: "/w", secure: true, linked: at };
  for (const [c, how] of [[{ column: "tasks" }, { kind: "new" }], [{}, { kind: "new" }], [{}, { kind: "new", worktree: true }], [{ session: inside }, { kind: "own" }]]) {
    const log = await give(card({ secure: true, ...c }), how);
    assert.deepEqual([...log.tab.argv.slice(0, 5)], ["kanban", "secure-run", "sp1", "1", "claude"]);
    assert.equal(worktreeOf(log), null);
    assert.match(log.kanban.at(-1), /^link 1 .*--secure/);
  }
  const told = await give(card({ secure: true, session: inside }), { kind: "own" }, { running: idle });
  assert.deepEqual([told.tab, told.sent.length], [null, 1]);
  await assert.rejects(give(card({ secure: true, refused: "no Docker" }), { kind: "new" }), /no Docker/);
});

test("a session from before the switch was changed isn't used", async () => {
  for (const [secure, was] of [[true, false], [false, true]]) {
    const log = await give(card({ secure, session: { ...inMain, secure: was } }), { kind: "own" }, { running: idle });
    assert.ok(log.tab.argv.includes(NEW));
    assert.deepEqual([log.tab.argv[0], log.sent.length], [secure ? "kanban" : "claude", 0]);
  }
});
