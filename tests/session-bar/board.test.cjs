// session-bar while the Kanban board is focused: the board has no session, so the right side
// shows the account's 5h and 7d limits from the newest info file on the machine of its space.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const HOUR = 3600000;
const later = (ms) => new Date(Date.now() + ms).toISOString();
const limits = (five, week, extra = {}) => [{ label: "5h", percent: five, ...extra }, { label: "7d", percent: week }];
const file = (meters, more = {}) => ({ model: "claude-opus-5-6", effort: "high", window: 1000000, at: Date.now(), meters, ...more });
const FULL = () => file([{ label: "ctx", percent: 77 }, ...limits(12, 34, { resetsAt: later(HOUR + 42 * 60000) })]);

// An element that keeps its text: every other call on it is a style and returns it.
function element() {
  const texts = [];
  const el = new Proxy({}, {
    get: (_t, k) => {
      if (k === "texts") return texts;
      if (typeof k === "symbol" || k === "toJSON") return undefined;
      if (k === "child") return (c) => { if (c !== null && c !== undefined) texts.push(...(c.texts ?? [String(c)])); return el; };
      if (k === "children") return (cs) => { for (const c of cs) el.child(c); return el; };
      if (k === "when") return (on, f) => { if (on) f(el); return el; };
      return () => el;
    },
  });
  return el;
}

const BOARD = { pane: "b", mod: "kanban", terminal: null };
const PANES = [
  BOARD,
  { pane: "other", mod: "git", terminal: null },
  { pane: "claude", terminal: "t1", app: "claude-code", cwd: "/w" },
];

// `newest` is what each machine's lookup prints, by machine ("" is here): { newest, resets }.
function harness(newest = {}, { popup = null } = {}) {
  const at = { pane: "b", machine: null };
  const lookups = [], reads = [], timers = [], overlays = [], clicks = {}, down = new Set();
  const B = load(mod("session-bar", "main.js"), ["SessionBar", "accountLimits", "REMOTE_POLL_MS"], {
    View: class {}, div: element, svg: element, v_flex: element, h_flex: element,
    spaces: () => [{ active: true, machine: at.machine }],
    panes: () => PANES,
    focused: () => ({ pane: at.pane }),
    exec: async (_cmd, args, opts) => {
      const on = opts?.on ?? "";
      if (!args[1]?.includes("ls -t")) return { code: 0, stdout: "/home/r", stderr: "" };
      lookups.push(on);
      if (down.has(on)) throw new Error("unreachable");
      const found = newest[on] ?? {};
      return { code: 0, stdout: [found.newest, found.resets].map((f) => (f ? JSON.stringify(f) : "")).join("\x1e"), stderr: "" };
    },
    readTextFile: async (path) => { reads.push(path); if (path.endsWith("/t1.json")) return JSON.stringify(file([{ label: "ctx", percent: 5 }], { at: 1 })); throw new Error("no such file"); },
    watchFolder: () => new Promise(() => {}), theme: () => ({}), home: () => "/home/u",
    layout: () => ({}), props: () => ({ popup }), run: () => {}, notify: () => {},
    openOverlay: (o) => overlays.push(o), closeOverlay: () => {}, setShared: () => {},
  });
  const bar = new B.SessionBar();
  Object.assign(bar, { popup, width: 1000, homes: {}, routerPlugins: {}, newest: {}, git: null, info: null });
  bar.refresh = () => {};
  const chip = bar.chip.bind(bar);
  bar.chip = (id, t, R, opts, ...kids) => { clicks[id] = opts.onClick; return chip(id, t, R, opts, ...kids); };
  let notified = 0;
  const cx = { notify: () => notified++, spawn: (f) => void f(cx), timer: { every: (ms, f) => timers.push({ ms, f }) } };
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  const texts = () => bar.render(cx).texts;
  // Draws (a change of focus starts a read), waits for the read, draws again.
  const show = async () => { texts(); await settle(); return texts().join(" "); };
  const poll = async () => { for (const t of timers.filter((t) => t.ms === B.REMOTE_POLL_MS)) t.f(cx); await settle(); };
  // The last look at every machine's newest file was more than 20 seconds ago.
  const age = () => { for (const c of Object.values(bar.newest)) c.t -= 20001; };
  return { B, bar, cx, at, lookups, reads, overlays, clicks, down, settle, texts, show, poll, age, notified: () => notified };
}
const plain = (x) => JSON.parse(JSON.stringify(x));

test("the board shows 5h with its countdown and 7d, and no ctx, model or router", async () => {
  const h = harness({ "": { newest: FULL() } });
  h.bar.routerPlugins[""] = true;
  const shown = await h.show();
  assert.match(shown, /5h 12% · 1h 42m 7d 34%$/);
  assert.doesNotMatch(shown, /ctx|Opus|high|1M|Router/);
  assert.deepEqual(h.reads, [], "no session's file is read for the board");
});

test("a board on another machine takes that machine's limits", async () => {
  const h = harness({ "": { newest: file(limits(1, 2)) }, duat: { newest: file(limits(56, 78)) } });
  assert.match(await h.show(), /5h 1% 7d 2%$/);
  h.at.machine = "duat";
  assert.doesNotMatch(h.texts().join(" "), /5h|7d/, "the numbers of the machine before are not kept");
  assert.match(await h.show(), /5h 56% 7d 78%$/);
  assert.deepEqual(h.lookups, ["", "duat"]);
});

test("another mod pane, or a space's board with no files, clears the limits", async () => {
  const h = harness({ "": { newest: FULL() } });
  await h.show();
  h.at.pane = "other";
  assert.doesNotMatch(await h.show(), /5h|7d/);
  assert.equal(h.bar.info, null);
  h.at.pane = "b";
  h.at.machine = "duat";
  assert.doesNotMatch(await h.show(), /5h|7d|%/);
  assert.equal(h.bar.info, null);
});

test("a read that ends after the focus left the board is dropped", async () => {
  const h = harness({ "": { newest: FULL() } });
  h.texts();
  h.at.pane = "other";
  h.texts();
  await h.settle();
  assert.equal(h.bar.info, null);
});

test("going from the board to the chat shows that session again", async () => {
  const h = harness({ "": { newest: FULL() } });
  await h.show();
  h.at.pane = "claude";
  assert.match(await h.show(), /Opus 5\.6 .* ctx 5% 5h 12%/);
  h.at.pane = "b";
  assert.doesNotMatch(await h.show(), /ctx|Opus/);
});

test("a newest file with only ctx gives way to the newest one with a reset time", async () => {
  const resets = file([{ label: "ctx", percent: 3 }, ...limits(41, 59, { resetsAt: later(HOUR) })], { at: 100 });
  const h = harness({ "": { newest: file([{ label: "ctx", percent: 9 }]), resets } });
  assert.match(await h.show(), /5h 41% · (1h 0m|59m) 7d 59%$/);
  assert.equal(h.bar.info.at, 100);
});

test("a newest file without a reset time gets the one another session knows", () => {
  const { B } = harness();
  const resetsAt = later(HOUR);
  const got = plain(B.accountLimits({ newest: { meters: limits(20, 30), at: 5 }, resets: { meters: limits(1, 2, { resetsAt }), at: 1 } }));
  assert.deepEqual(got, { at: 5, meters: limits(20, 30, { resetsAt }) });
  assert.equal(B.accountLimits({ newest: null, resets: null }), null);
  assert.equal(B.accountLimits({ newest: { meters: [{ label: "ctx", percent: 1 }] }, resets: null }), null);
});

test("a file written within 20 seconds of the last look shows up at a later poll", async () => {
  const newest = { "": { newest: file(limits(10, 20)) } };
  const h = harness(newest);
  h.bar.watchInfo(h.cx);
  await h.show();
  const looked = h.lookups.length;
  newest[""].newest = file(limits(11, 21));
  h.bar.readInfo(h.cx); // the folder watch: the look is still fresh
  await h.settle();
  assert.match(h.texts().join(" "), /5h 10% 7d 20%$/);
  const n = h.notified();
  await h.poll();
  assert.equal(h.lookups.length, looked, "a poll within 20 seconds asks nothing");
  assert.equal(h.notified(), n, "and redraws nothing");
  h.age();
  await h.poll();
  assert.match(h.texts().join(" "), /5h 11% 7d 21%$/);
  assert.equal(h.lookups.length, looked + 1);
});

test("the poll leaves a local mod pane alone", async () => {
  const h = harness({ "": { newest: FULL() } });
  h.bar.watchInfo(h.cx);
  h.at.pane = "other";
  await h.settle();
  await h.poll();
  assert.deepEqual(h.lookups, []);
});

test("a machine that stops answering shows no limits, until it answers again", async () => {
  const h = harness({ duat: { newest: file(limits(56, 78)) } });
  h.at.machine = "duat";
  h.bar.watchInfo(h.cx);
  await h.show();
  const looked = h.lookups.length;
  h.down.add("duat");
  h.age();
  await h.poll();
  assert.equal(h.lookups.length, looked + 1);
  assert.doesNotMatch(h.texts().join(" "), /5h|7d|%/);
  h.down.delete("duat");
  h.age();
  await h.poll();
  assert.match(h.texts().join(" "), /5h 56% 7d 78%$/);
});

test("a narrower window keeps both limits, then 5h alone", async () => {
  const h = harness({ "": { newest: FULL() } });
  await h.show();
  h.bar.width = 700;
  assert.match(h.texts().join(" "), /5h 12% · 1h 42m 7d 34%$/);
  h.bar.width = 500;
  const narrow = h.texts().join(" ");
  assert.match(narrow, /5h 12% · 1h 42m$/);
  assert.doesNotMatch(narrow, /7d/);
});

test("the card of the board's meters has a title, both limits and no model line", async () => {
  const h = harness({ "": { newest: FULL() } });
  await h.show();
  h.clicks["sb-m-7d"](h.cx);
  const [{ height, props }] = h.overlays;
  assert.equal(props.popup.router, null);
  const card = harness({}, { popup: props.popup }).texts();
  assert.match(card.join(" "), /^CLAUDE LIMITS 5h 12% resets .*7d 34% updated 0 min ago$/);
  assert.ok(!card.includes(""), "no empty model name");
  assert.equal(h.bar.claudeCardHeight({ ...props.popup.info, model: "m" }, null) - height, 9 + 18, "the model line's height is left out");
});
