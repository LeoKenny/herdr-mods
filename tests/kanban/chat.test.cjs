// The Kanban agent's chat beside the board: where it is, what its button does (mods/kanban/chat.js), and
// what fits in a narrow board. Herdr and the kanban command are stand-ins.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const { chatNow, chatWidth, fit, agentArgv, FULL, AGENT_PROMPT, args, setupText, readSetup } =
  load(mod("kanban", "board.js"), ["chatNow", "chatWidth", "fit", "agentArgv", "FULL", "AGENT_PROMPT", "args", "setupText", "readSetup"]);
const plain = (x) => JSON.parse(JSON.stringify(x));
const SPACE = { id: "sp1", machine: null, folder: "/w" };
const claude = (address, more = {}) => ({ address, argv: ["claude", "--session-id", "a"], state: "live", status: null, ...more });
const pane = (terminal, tab, more = {}) => ({ pane: `p-${terminal}`, terminal, tab, program: { shell: false }, ...more });
const now = (agent, { agents = [], terminals = [], panes = [] } = {}, space = SPACE) => plain(chatNow(agent, space, "k", { agents, terminals, panes }));

test("where the agent is", () => {
  const agent = { terminal: "t3", id: "a" };
  assert.deepEqual(now(null), { where: "none" });
  assert.deepEqual(now({ terminal: null, id: "a" }), { where: "closed", left: null });
  assert.equal(now(agent).where, "closed", "its terminal is gone");
  assert.equal(now(agent, { terminals: [claude("t3", { state: "finished" })] }).where, "closed");
  assert.deepEqual(now(agent, { terminals: [claude("t3", { status: "blocked" })] }), { where: "hidden", at: "t3", state: "blocked" });
  assert.deepEqual(now(agent, { terminals: [claude("t3")], panes: [pane("t3", "k")], agents: [{ address: "t3", status: "working" }] }),
    { where: "beside", at: "t3", state: "working" });
  assert.equal(now(agent, { terminals: [claude("t3")], panes: [pane("t3", "k")] }).state, "starting", "no status yet");
  assert.equal(now(agent, { terminals: [claude("t3")], panes: [pane("t3", "other")] }).where, "elsewhere");
});

test("a shell that Claude left is not the agent; its pane is known", () => {
  const shell = { terminals: [claude("t3")], panes: [pane("t3", "k", { program: { shell: true } })] };
  assert.deepEqual(now({ terminal: "t3", id: "a" }, shell), { where: "closed", left: "p-t3" });
  const byHand = { terminals: [claude("t3", { argv: ["bash"], status: "idle" })], panes: [pane("t3", "x")] };
  assert.equal(now({ terminal: "t3", id: "a" }, byHand).where, "elsewhere", "Claude typed in a shell is one");
});

test("on another machine terminals have its name", () => {
  const far = { id: "far/sp1", machine: "far" };
  assert.deepEqual(now({ terminal: "t3", id: "a" }, { terminals: [claude("t3"), claude("far/t3", { status: "idle" })] }, far),
    { where: "hidden", at: "far/t3", state: "idle" });
});

test("the chat's width: a share, what the user left, never more than half", () => {
  assert.equal(chatWidth(1300), 468);
  assert.equal(chatWidth(3000), 620);
  assert.equal(chatWidth(1000), 400);
  assert.equal(chatWidth(600), 300);
  assert.equal(chatWidth(1300, 550), 550);
  assert.equal(chatWidth(800, 550), 400);
});

test("a narrow board: icons only, and the open card takes the place of the columns", () => {
  assert.deepEqual(plain(fit(1300, false)), { panel: 0, columns: true, labels: true, name: true });
  assert.deepEqual(plain(fit(1300, true)), { panel: 416, columns: true, labels: true, name: true });
  assert.deepEqual(plain(fit(600, true)), { panel: 320, columns: true, labels: false, name: true });
  assert.deepEqual(plain(fit(400, true)), { panel: 400, columns: false, labels: false, name: false });
  assert.equal(fit(400, false).columns, true);
  assert.equal(fit(0, true).columns, true, "before the first layout");
});

test("how Claude is started: its settings, no tools that change files, and its instructions", () => {
  const setup = readSetup({ model: "sonnet", mode: "auto" });
  const argv = plain(agentArgv({ session: "a", resume: false, setup }));
  assert.deepEqual(argv.slice(0, 3), ["claude", "--session-id", "a"]);
  for (const x of ["--model=sonnet", "--permission-mode=auto", "--disallowedTools=Edit,Write,NotebookEdit", `--append-system-prompt=${AGENT_PROMPT}`]) assert.ok(argv.includes(x), x);
  assert.deepEqual(argv.filter((x) => x.startsWith("--settings") || x === "--no-chrome"), plain(FULL), "it keeps its skills and connectors");
  assert.deepEqual(plain(agentArgv({ session: "a", resume: true, setup })).slice(0, 3), ["claude", "--resume", "a"]);
});

test("the arguments that set, show and clear the agent", () => {
  assert.deepEqual(plain(args.agent({ session: "a", cwd: "/w", setup: "Opus" })), ["agent", "--session=a", "--cwd=/w", "--setup=Opus"]);
  assert.deepEqual(plain(args.agent({})), ["agent"]);
  assert.deepEqual(plain(args.agent(null)), ["agent", "--clear"]);
});

// A board 1300 px wide, alone in its tab "k". `terminals` are the ones that run; a started one appears.
function herdr({ agent = null, terminals = [], panes = [], saved = true, starts = true, spaces = [SPACE], zoom = 1 } = {}) {
  const app = { ran: [], asked: [], shared: {}, spaces };
  const mine = { pane: "board", mod: "kanban", tab: "k" };
  const view = app.view = { space: SPACE, board: { agent }, width: 1300 };
  const run = (name, a) => {
    app.ran.push([name, plain(a)]);
    if (name === "terminal.open" || name === "terminal.keep") view.width = 650;
  };
  const { toggleChat, keepWidth, endHidden } = load(mod("kanban", "chat.js"), ["toggleChat", "keepWidth", "endHidden"], {
    args, agentArgv, chatNow, chatWidth, setupText, run, Date,
    randomUUID: () => "new",
    spaces: () => app.spaces, panes: () => [mine, ...panes], agents: () => [], terminals: () => terminals,
    home: () => "/home", settings: () => ({ zoom }), shared: (k) => app.shared[k], setShared: (k, v) => { app.shared[k] = v; },
    kanban: async (_space, a) => { app.asked.push(plain(a).join(" ")); return { saved }; },
    appeared: async () => { if (!starts) throw new Error("Claude didn't start"); return "t9"; },
    firstFolder: async (_space, folders) => folders.find(Boolean) ?? null,
    setupOf: () => readSetup({ model: "opus" }),
    boardPane: () => mine,
  });
  const cx = { sleep: async () => { app.slept?.(); } };
  app.toggle = () => toggleChat(view, cx);
  app.keepWidth = () => keepWidth(view);
  app.end = () => endHidden(view, cx);
  app.names = () => app.ran.map(([name]) => name);
  return app;
}
const AGENT = { terminal: "t3", id: "a", cwd: "/old", setup: "Default" };

test("the first click starts a new conversation, linked before it opens", async () => {
  const app = herdr();
  await app.toggle();
  assert.deepEqual(app.names(), ["pane.focus", "terminal.open", "pane.resize"]);
  const open = app.ran[1][1];
  assert.deepEqual([open.place, open.folder, open.argv.slice(0, 3)], ["right", "/w", ["claude", "--session-id", "new"]]);
  assert.deepEqual(app.asked, ["agent --session=new --cwd=/w --setup=Opus", "agent --terminal=t9 --session=new --cwd=/w --setup=Opus"]);
  assert.deepEqual(app.ran[2][1], { pane: "board", direction: "right", px: 182 }, "650 becomes 468");
});

test("a closed one is resumed where it ran; without a saved conversation it starts new", async () => {
  const app = herdr({ agent: AGENT });
  await app.toggle();
  assert.deepEqual(app.ran[1][1].argv.slice(0, 3), ["claude", "--resume", "a"]);
  assert.equal(app.ran[1][1].folder, "/old");
  const empty = herdr({ agent: AGENT, saved: false });
  await empty.toggle();
  assert.deepEqual(empty.ran[1][1].argv.slice(0, 3), ["claude", "--session-id", "new"]);
});

test("a start that fails puts the record back", async () => {
  const app = herdr({ agent: AGENT, starts: false });
  await assert.rejects(app.toggle());
  assert.equal(app.asked.at(-1), "agent --terminal=t3 --session=a --cwd=/old --setup=Default");
  const first = herdr({ starts: false });
  await assert.rejects(first.toggle());
  assert.equal(first.asked.at(-1), "agent --clear");
});

test("hide parks it, and what the board grows by is the width it gets next time", async () => {
  const app = herdr({ agent: AGENT, terminals: [claude("t3", { status: "working" })], panes: [pane("t3", "k")] });
  app.view.width = 750;
  await app.toggle();
  assert.deepEqual(app.ran, [["terminal.park", { terminal: "t3" }]]);
  app.keepWidth();
  assert.deepEqual(app.shared, {}, "not before the board grew");
  app.view.width = 1300;
  app.keepWidth();
  assert.equal(app.shared["kanban.chat"], 550);
  app.view.width = 1700;
  app.keepWidth();
  assert.equal(app.shared["kanban.chat"], 550, "a later resize of the window doesn't count");
});

test("show brings the running one back, with that width", async () => {
  const app = herdr({ agent: AGENT, terminals: [claude("t3", { status: "idle" })] });
  app.shared["kanban.chat"] = 550;
  await app.toggle();
  assert.deepEqual(app.ran, [["pane.focus", { pane: "board" }], ["terminal.keep", { terminal: "t3", place: "right" }],
    ["pane.resize", { pane: "board", direction: "right", px: 100 }]]);
  assert.deepEqual(app.asked, []);
});

test("in another tab the button goes there; behind a zoomed board it ends the zoom", async () => {
  const run = { agent: AGENT, terminals: [claude("t3", { status: "idle" })] };
  const other = herdr({ ...run, panes: [pane("t3", "x")] });
  await other.toggle();
  assert.deepEqual(other.ran, [["agent.focus", { terminal: "t3" }]]);
  const zoomed = herdr({ ...run, panes: [pane("t3", "k", { zoomed: true })] });
  await zoomed.toggle();
  assert.deepEqual(zoomed.names(), ["pane.zoom"]);
});

test("a hidden chat ends with its space, not with the board's tab", async () => {
  const hidden = { agent: AGENT, terminals: [claude("t3", { status: "idle" })] };
  const tab = herdr(hidden);
  await tab.end();
  assert.deepEqual(tab.ran, []);
  const space = herdr(hidden);
  space.slept = () => { space.spaces = []; }; // listed at first
  await space.end();
  assert.deepEqual(space.ran, [["terminal.kill", { terminal: "t3" }]]);
});
