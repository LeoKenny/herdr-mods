// mods/kanban/board.js: what each column shows, where a dragged card lands, and the commands asked for.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const { COLUMNS, STATES, readBoard, localId, matches, columnCards, dropBefore, place, noteFor, progress, folderName, ago, args,
  canPlan, sessionState, tabName, planTask, workTask, claudeArgv, LEAN, FULL, backTo, SETUP, readSetup, setupText, worktreeName, sameFolder, asksToStart, waitingGroups, acceptsNow, workLine, fromLine, noteOf,
  keyOf, hasSessions, canDeleteSessions, ticksAtFirst, sendCheck, hcError, awaitSend, workedBefore, startHow, mergesElsewhere, mergeHow, linksOf, helperTree, helpersNow, linkState } = load(
  mod("kanban", "board.js"),
  ["COLUMNS", "STATES", "readBoard", "localId", "matches", "columnCards", "dropBefore", "place", "noteFor", "progress", "folderName", "ago", "args",
    "canPlan", "sessionState", "tabName", "planTask", "workTask", "claudeArgv", "LEAN", "FULL", "backTo", "SETUP", "readSetup", "setupText", "worktreeName", "sameFolder", "asksToStart", "waitingGroups", "acceptsNow", "workLine", "fromLine", "noteOf",
    "keyOf", "hasSessions", "canDeleteSessions", "ticksAtFirst", "sendCheck", "hcError", "awaitSend", "workedBefore", "startHow", "mergesElsewhere", "mergeHow", "linksOf", "helperTree", "helpersNow", "linkState"],
);

const NOW = Date.parse("2026-12-22T12:00:00Z");
const daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString();
const card = (id, column, more = {}) => ({ id, column, title: `card ${id}`, description: "", project: null, checklist: [], moved: daysAgo(0), ...more });
const ids = (cards) => cards.map((c) => c.id);
const plain = (x) => JSON.parse(JSON.stringify(x));

test("the columns are the ones of the kanban command", () => {
  assert.deepEqual(COLUMNS.map((c) => c.id), ["ideas", "tasks", "executing", "stuck", "review", "done"]);
});

test("a space without a board is empty; a board of another version is refused", () => {
  assert.deepEqual(plain(readBoard(null)), { cards: [] });
  assert.equal(readBoard('{"version":1,"cards":[]}').cards.length, 0);
  assert.throws(() => readBoard('{"version":2,"cards":[]}'), /version 2/);
  assert.throws(() => readBoard("[]"), /isn't a board/);
});

test("a space of another machine is known there without the machine's name", () => {
  assert.equal(localId({ id: "duat/sp1", machine: "duat" }), "sp1");
  assert.equal(localId({ id: "sp1", machine: null }), "sp1");
});

test("search looks at the number, title, description, project and steps", () => {
  const c = card(12, "tasks", { title: "Fix Login", description: "the form", project: "/w/api", checklist: [{ text: "write tests", done: false }] });
  for (const q of ["", "  ", "#12", "login", "FORM", "api", "tests"]) assert.ok(matches(c, q), q);
  for (const q of ["#1", "logout"]) assert.ok(!matches(c, q), q);
});

test("Done is newest first and keeps the last 7 days, unless all are asked for or searched", () => {
  const cards = [card(1, "done", { moved: daysAgo(6) }), card(2, "done", { moved: daysAgo(8) }), card(3, "done", { moved: daysAgo(1) }), card(4, "tasks", { moved: daysAgo(30) })];
  const show = (o) => { const r = columnCards(cards, "done", { now: NOW, ...o }); return [ids(r.cards), r.hidden]; };
  assert.deepEqual(plain(show()), [[3, 1], 1]);
  assert.deepEqual(plain(show({ all: true })), [[3, 1, 2], 0]);
  assert.deepEqual(plain(show({ query: "card 2" })), [[2], 0]);
  assert.deepEqual(plain(ids(columnCards(cards, "tasks", { now: NOW }).cards)), [4]);
});

test("a dragged card lands above the card under the pointer, or below it on the lower half", () => {
  const shown = [card(1), card(2), card(3)];
  assert.equal(dropBefore(shown, 2, false, 9), 2);
  assert.equal(dropBefore(shown, 2, true, 9), 3);
  assert.equal(dropBefore(shown, 3, true, 9), null);
  assert.equal(dropBefore(shown, 1, true, 2), 3, "the dragged card itself is not a place");
  assert.equal(dropBefore(shown, 2, false, 2), 3, "over itself it stays where it is");
});

test("place moves a card like the command does", () => {
  const cards = [card(1, "tasks"), card(2, "review"), card(3, "tasks"), card(4, "ideas")];
  assert.deepEqual(ids(place(cards, 4, "tasks", 3)), [1, 2, 4, 3]);
  assert.deepEqual(ids(place(cards, 1, "tasks", null)), [2, 3, 4, 1]);
  assert.deepEqual(ids(place(cards, 2, "tasks", null)), [2, 1, 3, 4], "sent back: on top");
  assert.equal(place(cards, 4, "done", null, NOW).at(-1).moved, new Date(NOW).toISOString());
  assert.equal(cards[3].column, "ideas", "the cards given are not changed");
});

test("place gives the same array back when nothing changes", () => {
  const cards = [card(1, "tasks"), card(2, "review"), card(3, "tasks")];
  assert.equal(place(cards, 3, "tasks", null), cards);
  assert.equal(place(cards, 1, "tasks", 3), cards);
  assert.equal(place(cards, 1, "tasks", 1), cards);
  assert.equal(place(cards, 9, "tasks", null), cards);
});

test("only moving to Stuck and leaving Review ask for a note", () => {
  assert.equal(noteFor(card(1, "executing"), "stuck"), "stuck");
  assert.equal(noteFor(card(1, "review"), "tasks"), "back");
  assert.equal(noteFor(card(1, "review"), "executing"), "back");
  assert.equal(noteFor(card(1, "review"), "done"), null);
  assert.equal(noteFor(card(1, "stuck"), "stuck"), null);
  assert.equal(noteFor(card(1, "ideas"), "tasks"), null);
});

test("texts can't be taken for options of the command", () => {
  assert.deepEqual(plain(args.add("-x", "ideas")), ["add", "--column=ideas", "--", "-x "]);
  assert.deepEqual(plain(args.move(3, "tasks", 4, " ")), ["move", "3", "tasks", "--before=4"]);
  assert.deepEqual(plain(args.move(3, "stuck", null, "-")), ["move", "3", "stuck", "--note=- "], "a lone dash would read standard input");
  assert.deepEqual(plain(args.move(3, "tasks", null, "", true)), ["move", "3", "tasks", "--undo"]);
  assert.deepEqual(plain(args.edit(3, "project", "")), ["edit", "3", "--project="]);
});

test("small texts", () => {
  assert.deepEqual(plain(progress(card(1, "tasks", { checklist: [{ done: true }, { done: false }] }))), { done: 1, total: 2 });
  assert.equal(folderName("/home/u/api/"), "api");
  assert.equal(folderName(null), "");
  assert.deepEqual([0, 5 / 1440, 3 / 24, 2, 40].map((d) => ago(daysAgo(d), NOW)), ["just now", "5m ago", "3h ago", "2d ago", daysAgo(40).slice(0, 10)]);
});

test("only cards whose work hasn't started can be planned", () => {
  assert.deepEqual(COLUMNS.map((c) => c.id).filter((c) => canPlan(card(1, c))), ["ideas", "tasks"]);
});

test("a card's session is starting, closed, or what its agent reports", () => {
  const here = { id: "sp1", machine: null }, there = { id: "duat/sp1", machine: "duat" };
  const linked = (terminal, days = 1) => card(1, "ideas", { session: { terminal, id: "s", linked: daysAgo(days) } });
  const state = (c, space, agents = [], terminals = []) => sessionState(c, space, agents, terminals, NOW);
  assert.equal(state(card(1, "ideas", { session: null }), here), null);
  assert.equal(state(linked("t7"), here, [{ address: "t7", status: "working" }]), "working");
  assert.equal(state(linked("t7"), there, [{ address: "t7", status: "working" }]), "closed", "another machine's t7");
  assert.equal(state(linked("t7"), there, [{ address: "duat/t7", status: "blocked" }]), "blocked");
  assert.equal(state(linked("t7"), here, [], [{ address: "t7" }]), "closed", "its shell is left, the agent ended");
  assert.equal(state(linked("t7", 0), here, [], [{ address: "t7" }]), "starting");
  assert.equal(state(linked("t7", 0), here), "closed", "its terminal is gone already");
  assert.equal(state(linked(null, 0), here), "starting");
  assert.equal(state(linked(null), here), "closed");
  for (const s of ["starting", "working", "blocked", "done", "idle", "closed"]) assert.ok(STATES[s].text, s);
});

test("a session's tab is named after its card, cut between words", () => {
  assert.equal(tabName({ id: 3, title: "Fix login" }), "#3 Fix login");
  assert.equal(tabName({ id: 3, title: "Test LLM models using basalt and other frameworks" }), "#3 Test LLM models using basalt…");
  assert.ok(tabName({ id: 3, title: "x".repeat(90) }).length <= 36);
});

// What the hook in the command looks for.
const COMMAND = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "..", "services", "kanban", "kanban"), "utf8");
const constant = (name) => COMMAND.match(new RegExp(`^${name} = "(.*)"$`, "m"))[1];

test("the planning message only asks for the agreement while the card is an idea", () => {
  const idea = planTask({ id: 3, title: "Fix login", column: "ideas" });
  assert.match(idea, /#3 .*"Fix login"/);
  assert.ok(idea.includes(`"${constant("AGREE_QUESTION")}"`) && idea.includes(`"${constant("AGREE_ANSWER")}"`), "the words the hook knows");
  assert.match(idea, /AskUserQuestion dialog, never in plain text/);
  assert.match(idea, /don't start the work/);
  assert.doesNotMatch(planTask({ id: 3, title: "Fix login", column: "tasks" }), /Do you agree/);
});

const DEFAULT = readSetup(null);

test("claude starts with a known id or resumes it, and may only run the card's command unasked", () => {
  const allowed = "--allowedTools=Bash(kanban),Bash(kanban *),Read(~/.config/herdr-app/data/kanban/images/**)";
  assert.deepEqual(plain(claudeArgv({ session: "s", setup: DEFAULT })), ["claude", "--session-id", "s", allowed, ...LEAN]);
  assert.deepEqual(plain(claudeArgv({ session: "s", setup: DEFAULT, full: true })), ["claude", "--session-id", "s", allowed, ...FULL]);
  assert.deepEqual(plain(claudeArgv({ session: "s", resume: true, setup: DEFAULT, worktree: "card-1" })), ["claude", "--resume", "s", allowed, ...LEAN]);
  assert.deepEqual(plain(claudeArgv({ session: "s", setup: readSetup({ model: "sonnet", effort: "high", mode: "auto" }), worktree: "card-1" })),
    ["claude", "--session-id", "s", allowed, "--model=sonnet", "--effort=high", "--permission-mode=auto", ...LEAN, "--worktree=card-1"]);
});

test("a setup keeps only what is offered, and never offers to skip permissions", () => {
  assert.deepEqual(plain(readSetup({ model: "gone", effort: "max", other: 1 })), { model: "", effort: "max", mode: "" });
  assert.equal(setupText(DEFAULT), "Default");
  assert.equal(setupText(readSetup({ model: "opus", effort: "xhigh" })), "Opus · Extra high");
  assert.ok(!SETUP.some((s) => s.options.some(([v]) => /bypass|dontAsk/.test(v))));
});

test("the same folder counts only for a card with a session there and no worktree", () => {
  const work = (id, more) => card(id, "executing", { project: "/w/api", session: { id: "s" }, ...more });
  const mine = card(1, "tasks", { project: "/w/api" });
  assert.equal(sameFolder([mine, work(2)], mine).id, 2);
  assert.equal(sameFolder([mine, work(2, { project: "/w/web" })], mine), null);
  assert.equal(sameFolder([mine, work(2, { session: null })], mine), null, "the user does that one");
  assert.equal(sameFolder([mine, work(2, { session: { id: "s", worktree: "card-2" } })], mine), null);
  assert.equal(sameFolder([mine, work(2, { column: "review" })], mine), null);
  assert.equal(sameFolder([work(2)], card(1, "tasks")), null, "no project");
  assert.notEqual(worktreeName(mine, { id: "spaaaa1111" }), worktreeName(mine, { id: "spaaaa2222" }));
  assert.equal(worktreeName(mine, { id: "duat/spaaaa1111", machine: "duat" }), "card-1-1111");
});

test("starting asks only when there is something to choose", () => {
  const c = (session, history = []) => card(1, "tasks", { session, history });
  const planned = { id: "s", terminal: "t1", setup: "Opus" };
  const worked = [{ from: "tasks", to: "executing" }, { from: "executing", to: "review" }, { from: "review", to: "tasks" }];
  assert.equal(asksToStart(c(null), null, null), true, "no session");
  assert.equal(asksToStart(c(planned), "idle", null), false, "a new session does the work");
  assert.equal(asksToStart(c(planned), "closed", null), false, "a closed planning session isn't needed");
  assert.equal(asksToStart(c(planned), "idle", card(2)), true, "the folder is in use");
  assert.equal(asksToStart(c(planned), "blocked", null), true, "it waits for an answer");
  assert.equal(asksToStart(c(planned, worked), "idle", null), false, "its work session goes on");
  assert.equal(asksToStart(c(planned, worked), "closed", null), false, "it is resumed");
  assert.equal(asksToStart(c({ terminal: "t1", id: null }, worked), "closed", null), true, "nothing to resume");
});

test("the work starts in a new session, unless it was started before and not taken back", () => {
  const c = (history, column = "tasks") => card(1, column, { history });
  const start = { from: "tasks", to: "executing" }, back = { from: "executing", to: "tasks" };
  assert.equal(workedBefore(c([])), false);
  assert.equal(workedBefore(c([start, { ...back, undo: true }])), false, "undone, or its start failed");
  assert.equal(workedBefore(c([start, { from: "tasks", to: "tasks", note: "edited" }, { ...back, undo: true }])), false, "edits aren't moves");
  assert.equal(workedBefore(c([start, back])), true, "moved back by hand after it started");
  assert.equal(workedBefore(c([start, { from: "executing", to: "stuck" }, { from: "stuck", to: "executing" }, { from: "executing", to: "review" }])), true);
  assert.equal(workedBefore(c([start], "executing")), false, "the present stay doesn't count");
  assert.equal(workedBefore(c([start, { ...back, undo: true }], "executing")), false, "shown moved, not read again yet");
  assert.equal(workedBefore(c([start, back], "executing")), true, "shown moved, not read again yet");
  assert.equal(workedBefore(c([start, { ...back, undo: true }, start], "executing")), false);
  assert.deepEqual(plain(startHow(c([start, { ...back, undo: true }]))), { kind: "new" });
  assert.deepEqual(plain(startHow(c([start, back]))), { kind: "own" });
});

test("the work message says how to report, and goes on after a first try", () => {
  const first = workTask(card(1, "executing", { history: [{ to: "executing" }] }));
  assert.match(first, /^Do card #1/);
  assert.match(first, /AskUserQuestion dialog, never in plain text/);
  assert.doesNotMatch(first, /kanban (start|stuck|review)/, "the hook moves the card");
  assert.doesNotMatch(first, /worktree/);
  assert.match(workTask(card(1, "executing", { history: [{ to: "executing" }, { to: "stuck" }, { to: "executing" }] }), "card-1-1111"), /^Go on with .*worktree named card-1-1111/);
});

test("a link is asked for with what is known of the session", () => {
  assert.deepEqual(plain(args.link(3, { terminal: "t1", session: null, setup: "Opus · High", take: true })), ["link", "3", "--take", "--terminal=t1", "--setup=Opus · High"]);
});

test("a session the board started says so when it is linked", () => {
  assert.deepEqual(plain(args.link(3, { session: "s1", terminal: "t1", started: true })), ["link", "3", "--started", "--terminal=t1", "--session=s1"]);
  assert.deepEqual(plain(args.link(3, { terminal: "t1" })), ["link", "3", "--terminal=t1"]);
});

test("the sessions of a card are listed, and the chosen ones erased, by id or by terminal", () => {
  assert.deepEqual(plain(args.sessions(3)), ["sessions", "3"]);
  assert.deepEqual(plain(args.erase(3, ["s1", "t7"])), ["erase", "3", "--session", "s1", "--session", "t7"]);
});

test("a session is known by its id, or by its terminal until it has one", () => {
  assert.equal(keyOf({ id: "s1", terminal: "t1" }), "s1");
  assert.equal(keyOf({ id: null, terminal: "t1" }), "terminal:t1");
});

test("a card has sessions when it has a current one or a list of them", () => {
  assert.equal(hasSessions(card(1, "done")), false);
  assert.equal(hasSessions(card(1, "done", { session: { id: "s1" } })), true);
  assert.equal(hasSessions(card(1, "done", { sessions: [{ id: "s1" }] })), true);
});

test("only a card in Done with a session that can be deleted offers to delete sessions", () => {
  const can = (c, ...others) => canDeleteSessions(c, [c, ...others]);
  assert.equal(can(card(1, "done")), false, "no session");
  assert.equal(can(card(1, "done", { session: null, sessions: [] })), false, "all were deleted");
  assert.equal(can(card(1, "done", { session: { id: "s1" } })), true, "a card from before the list");
  assert.equal(can(card(1, "done", { sessions: [{ id: "s1" }] })), true);
  assert.equal(can(card(1, "done", { session: { terminal: "t1" } })), true, "linked, but it never answered");
  assert.equal(can(card(1, "review", { session: { id: "s1" } })), false, "not accepted yet");
  const mine = card(1, "done", { session: { id: "s1" }, sessions: [{ id: "s1" }] });
  assert.equal(can(mine, card(2, "executing", { session: { id: "s1" } })), false, "an unfinished card holds it");
  assert.equal(can(mine, card(2, "done", { session: { id: "s1" } })), true, "a finished one doesn't");
  assert.equal(can({ ...mine, sessions: [{ id: "s1" }, { id: "s2" }] }, card(2, "executing", { session: { id: "s1" } })), true, "one of two is free");
});

test("in Done the board's own sessions are ticked, except working, waiting or held ones; nothing else is", () => {
  const rows = [
    { id: "plan", started: true, holder: null },
    { id: "hand", started: false, holder: null },
    { id: "held", started: true, holder: 4 },
    { id: "busy", started: true, holder: null },
    { id: "ask", started: true, holder: null },
  ];
  const states = { plan: "idle", hand: "idle", held: "idle", busy: "working", ask: "blocked" };
  const stateOf = (r) => states[r.id];
  assert.deepEqual([...ticksAtFirst(card(1, "done"), rows, stateOf)], ["plan"]);
  assert.deepEqual([...ticksAtFirst(card(1, "executing"), rows, stateOf)], [], "in any other column nothing is ticked");
});

test("what waits is grouped by open space; closed spaces and silent machines come apart", () => {
  const board = (id, name, ...columns) => ({ space: { id, name }, cards: columns.map((column, i) => ({ id: i + 1, column })) });
  const spaces = [{ id: "sp1", machine: null }, { id: "sp2", machine: null }, { id: "far/sp1", machine: "far" }, { id: "off/sp1", machine: "off" }];
  const read = new Map([[null, [board("gone", "Old", "stuck"), board("sp1", "One", "review", "stuck")]], ["far", [board("sp1", "Far", "review")]], ["off", null]]);
  const w = waitingGroups(read, spaces);
  assert.deepEqual(plain(w.groups.map((g) => [g.space.id, g.cards.length])), [["sp1", 2], ["far/sp1", 1]]);
  assert.deepEqual([w.review, w.stuck], [2, 1], "the closed space isn't counted");
  assert.deepEqual(plain(w.closed), [{ machine: null, name: "Old", count: 1 }]);
  assert.deepEqual(plain(w.offline), ["off"]);
  assert.deepEqual([waitingGroups(new Map(), spaces).review, plain(waitingGroups(new Map(), spaces).offline)], [0, []], "nothing read yet");
});

test("leaving the board goes to the tab it was opened from, or a neighbor when that is gone", () => {
  const tabs = ["a", "b", "k", "c"].map((id) => ({ id, settled: id === "c" }));
  assert.equal(backTo(tabs, "k", "a"), "a");
  assert.equal(backTo(tabs, "k", "gone"), "b");
  assert.equal(backTo(tabs, "k", undefined), "b");
  assert.equal(backTo(tabs.slice(2), "k", undefined), "c", "a settled tab only when there is no other");
  assert.equal(backTo([tabs[2]], "k", undefined), null);
});

test("Accept is the command's: only Review -> Done is taken from the board as an accept", () => {
  assert.equal(acceptsNow(card(1, "review"), "done"), true);
  assert.equal(acceptsNow(card(1, "executing"), "done"), false, "dragged from elsewhere is not an accept");
  assert.equal(acceptsNow(card(1, "review"), "tasks"), false);
});

test("the git work of a card reads as branch → target", () => {
  assert.equal(workLine({ branch: "feat", target: "main", worktree: "/w/feat" }), "feat → main");
  assert.equal(workLine({ branch: "feat", target: null }), "feat → no target written");
  assert.equal(workLine(null), "");
  assert.equal(workLine({ branch: null, target: "main" }), "");
});

test("a card's note: why it waits, its result, or why it is merged after Accept; else what it was sent back for", () => {
  assert.equal(noteOf(card(1, "stuck", { stuck: "needs a key" })), "needs a key");
  assert.equal(noteOf(card(1, "review", { result: "done" })), "done");
  assert.equal(noteOf(card(1, "executing", { merging: "feat isn't merged into main" })), "Merging: feat isn't merged into main");
  assert.equal(noteOf(card(1, "tasks", { feedback: "more tests" })), "more tests");
  assert.equal(noteOf(card(1, "executing", { merging: null, feedback: null })), null);
});

test("a message is typed with the check that herdr-core's status allows; done goes without one", () => {
  assert.deepEqual(plain(sendCheck("idle")), ["--if", "idle"]);
  assert.deepEqual(plain(sendCheck("working")), ["--if", "working"]);
  assert.deepEqual(plain(sendCheck("done")), [], "hc send --if knows no done");
  for (const status of ["blocked", "error", null, undefined]) assert.equal(sendCheck(status), null, String(status));
});

test("a failed hc send is told by its JSON error's message, else its last line", () => {
  const refused = '{"error":{"hint":"nothing was typed","kind":"status_mismatch","message":"t104 is done, not idle"}}\n';
  assert.equal(hcError(refused), "t104 is done, not idle");
  assert.equal(hcError("warning\nno such terminal\n"), "no such terminal");
  assert.equal(hcError(""), "");
  assert.equal(hcError(undefined), "");
});

const link = (id, more = {}) => ({ id, terminal: `t-${id}`, parent: null, linked: daysAgo(1), ...more });

test("helpers are listed under the session that started them, and none gets lost", () => {
  const tree = (session, helpers) => plain(helperTree(card(1, "executing", { session, helpers })).map((x) => [x.link.id, x.depth]));
  const helpers = [link("c", { parent: "t-b" }), link("hand"), link("b", { parent: "t-main" }), link("d", { parent: "t-hand" })];
  assert.deepEqual(tree(link("main"), helpers), [["b", 1], ["c", 2], ["hand", 0], ["d", 1]]);
  assert.deepEqual(tree(null, helpers), [["hand", 0], ["d", 1], ["b", 0], ["c", 1]], "its parent isn't linked any more");
  assert.deepEqual(tree(null, [link("x", { parent: "t-y" }), link("y", { parent: "t-x" })]).length, 2, "a circle");
  assert.deepEqual(tree(link("main"), undefined), []);
});

test("the tile counts the helpers that aren't closed, and names one that needs you", () => {
  const states = { a: "working", b: "closed", c: "blocked" };
  const now = (...ids) => helpersNow(card(1, "executing", { helpers: ids.map((i) => link(i)) }), (l) => states[l.id]);
  assert.deepEqual(plain(now("a", "b")), { count: 1, blocked: null });
  assert.equal(now("a", "c").blocked.id, "c");
  assert.deepEqual(plain(helpersNow(card(1, "ideas"), () => "idle")), { count: 0, blocked: null }, "a card of an old board");
});

test("a helper in no tab has the status of its terminal", () => {
  const space = { machine: null };
  assert.equal(linkState(link("a"), space, [], [{ address: "t-a", status: "working" }], NOW), "working");
  assert.equal(linkState(link("a"), space, [], [{ address: "t-a", status: null }], NOW), "closed");
  assert.equal(linkState(link("a"), space, [{ address: "t-a", status: "idle" }], [{ address: "t-a", status: "working" }], NOW), "idle");
});

test("what is asked of the command for helpers", () => {
  assert.deepEqual(plain(args.link(4, { terminal: "t2", helper: true, take: true })), ["link", "4", "--take", "--helper", "--terminal=t2"]);
  assert.deepEqual(plain(args.unlink(4)), ["unlink", "4"]);
  assert.deepEqual(plain(args.unlink(4, link("a"))), ["unlink", "4", "--session=a"]);
  assert.deepEqual(plain(args.main(4, { terminal: "t2", id: null })), ["main", "4", "--session=t2"]);
});

test("a session that an unfinished card has as a helper can't be deleted from a finished one", () => {
  const done = card(1, "done", { sessions: [{ id: "s", started: true }] });
  assert.ok(canDeleteSessions(done, [done]));
  assert.ok(!canDeleteSessions(done, [done, card(2, "executing", { helpers: [link("s")] })]));
});

test("children of a session the board started are ticked, unless they work or wait for an answer", () => {
  const rows = [["idle", true], ["working", true], ["blocked", true], ["hand", false]].map(([id, started]) => ({ id, started, child: true, holder: null }));
  assert.deepEqual([...ticksAtFirst(card(1, "done"), rows, (r) => (r.id === "hand" ? "idle" : r.id))], ["idle"]);
});

test("a send that takes longer than the wait is shown as held until it ends", async () => {
  const seen = [];
  const later = (value) => new Promise((ok) => setTimeout(() => ok(value), 30));
  const never = () => new Promise(() => {});
  const soon = () => new Promise((ok) => setTimeout(ok, 5));
  assert.equal(await awaitSend(Promise.resolve({ code: 0 }), never, (on) => seen.push(on)).then((r) => r.code), 0);
  assert.deepEqual(seen, [], "a quick send is never held");
  assert.equal((await awaitSend(later({ code: 0 }), soon, (on) => seen.push(on))).code, 0);
  assert.deepEqual(seen, [true, false]);
  seen.length = 0;
  await assert.rejects(awaitSend(new Promise((_ok, no) => setTimeout(() => no(new Error("gone")), 30)), soon, (on) => seen.push(on)), /gone/);
  assert.deepEqual(seen, [true, false], "held ends also when the send fails");
});

test("a held message has its own words on the card", () => {
  assert.equal(STATES.held.text, "Waits until you stop typing");
});

test("a card says which card and session it was filed from", () => {
  const session = "11111111-1111-4111-8111-111111111111";
  assert.strictEqual(fromLine({ fromCard: 7, fromSession: session }), "From #7 · session 11111111");
  assert.strictEqual(fromLine({ fromCard: null, fromSession: session }), "From session 11111111");
  assert.strictEqual(fromLine({ fromCard: 7 }), "From #7");
  assert.strictEqual(fromLine({}), "");
});

test("accepted work is merged by the card's session, unless that one sits in a worktree", () => {
  const merging = (session, more = {}) => card(1, "executing", { project: "/w", merging: "not merged", session, work: { branch: "feat", target: "main", worktree: "/trees/feat" }, ...more });
  const elsewhere = (...a) => mergesElsewhere(merging(...a));
  assert.ok(elsewhere({ id: "a", cwd: "/w", worktree: "card-1" }), "Claude made the worktree, and was started in the project");
  assert.ok(elsewhere({ id: "a", cwd: "/trees/feat" }));
  assert.ok(elsewhere({ id: "a", cwd: "/trees/feat/src" }));
  assert.ok(elsewhere({ id: "a", cwd: "/w/.claude/worktrees/other" }));
  assert.ok(!elsewhere({ id: "a", cwd: "/w" }));
  assert.ok(!elsewhere({ id: "a", cwd: "/trees/feature" }), "another folder that starts the same");
  assert.ok(!elsewhere({ id: "a", cwd: null }));
  assert.ok(!elsewhere({ id: "a", cwd: "/w/api" }, { project: "/w/api", work: { branch: "main", target: "main", worktree: "/w/" } }), "the main checkout itself");
  assert.ok(!elsewhere(null));
  assert.ok(!elsewhere({ id: "a", worktree: "card-1" }, { merging: null }), "only accepted work");
  assert.equal(mergeHow(merging({ id: "a", worktree: "card-1" }, { callback: true })).kind, "own", "called back");
  assert.equal(mergeHow(merging(null)).kind, "new");
  assert.equal(mergeHow(merging({ id: "a", cwd: "/w" })).kind, "own");
  assert.equal(mergeHow(merging({ id: "a", worktree: "card-1" })).kind, "new");
  const history = [{ from: "tasks", to: "executing" }, { from: "executing", to: "review" }, { from: "review", to: "executing" }, { from: "executing", to: "stuck" }];
  assert.equal(startHow(merging({ id: "a", worktree: "card-1" }, { column: "stuck", history })).kind, "new");
  assert.equal(startHow(merging({ id: "a", cwd: "/w" }, { column: "stuck", history })).kind, "own");
});
