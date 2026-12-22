// session-bar's reset times: the 5h countdown in the bar, the clock times in the card, what
// shows once a window has ended, and nothing new for a file without reset times. Also the
// plugin's side: the meters it writes.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { load, mod } = require("../support/load.cjs");

const plain = (x) => JSON.parse(JSON.stringify(x));
const MIN = 60000, HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();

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

function harness(popup = null) {
  const B = load(mod("session-bar", "main.js"), ["SessionBar", "resetsIn", "withResets", "timeLeft", "resetClock", "withFreshLimits", "withKnownResets", "NEWEST_SH"], {
    View: class {}, div: element, svg: element, v_flex: element, h_flex: element,
    spaces: () => [], panes: () => [{ pane: "p1", terminal: "t1", app: "claude-code", cwd: "/w" }],
    focused: () => ({ pane: "p1" }), exec: async () => ({}), readTextFile: async () => "",
    watchFolder: () => new Promise(() => {}), theme: () => ({}), home: () => "/home/u",
    layout: () => ({}), props: () => ({ popup }), run: () => {}, notify: () => {},
    openOverlay: () => {}, closeOverlay: () => {}, setShared: () => {},
  });
  const bar = new B.SessionBar();
  Object.assign(bar, { popup, width: 1000, homes: {}, routerPlugins: {}, newest: {}, git: null, info: null, infoFor: "t1", key: JSON.stringify(["/w", null]) });
  let notified = 0;
  const cx = { notify: () => notified++, spawn: () => {} };
  return { B, bar, cx, notified: () => notified, text: () => bar.render(cx).texts.join(" ") };
}
const { B } = harness();

test("the countdown reads as hours and minutes, minutes alone under an hour, then reset", () => {
  const now = Date.now(), left = (ms) => B.timeLeft({ resetsAt: iso(now + ms) }, now);
  assert.equal(left(HOUR + 42 * MIN), "1h 42m");
  assert.equal(left(5 * HOUR), "5h 0m");
  assert.equal(left(42 * MIN), "42m");
  assert.equal(left(HOUR - 1), "1h 0m", "never 60m");
  assert.equal(left(1), "1m", "never 0m");
  assert.equal(left(0), "reset");
  assert.equal(left(-HOUR), "reset");
});

test("no countdown and no clock without a readable reset time", () => {
  for (const m of [undefined, null, {}, { resetsAt: null }, { resetsAt: "soon" }]) {
    assert.equal(B.timeLeft(m), null);
    assert.equal(B.resetClock(m), null);
  }
});

test("the clock is the local time, with the day only when it isn't today", () => {
  const now = new Date(2026, 11, 22, 12, 28).getTime(); // a Tuesday
  const at = (...d) => B.resetClock({ resetsAt: new Date(...d).toISOString() }, now);
  assert.equal(at(2026, 11, 22, 14, 10), "resets 14:10");
  assert.equal(at(2026, 11, 24, 9, 0), "resets Thu 09:00");
  assert.equal(at(2026, 11, 23, 1, 5), "resets Wed 01:05");
  assert.equal(at(2026, 11, 22, 12, 0), "reset 12:00");
});

test("a limit whose window has ended is at 0; the others keep their reading", () => {
  const now = Date.now();
  const ctx = { label: "ctx", percent: 40 }, week = { label: "7d", percent: 26, resetsAt: iso(now + 48 * HOUR) };
  const out = plain(B.withResets([ctx, { label: "5h", percent: 67, resetsAt: iso(now - 1) }, week], now));
  assert.deepEqual(out.map((m) => m.percent), [40, 0, 26]);
  assert.deepEqual(plain(B.withResets(undefined)), []);
});

test("the newest file's reset time comes with its limits", () => {
  const five = { label: "5h", percent: 13, resetsAt: iso(5000) };
  const out = plain(B.withFreshLimits({ meters: [{ label: "ctx", percent: 40 }, { label: "5h", percent: 2, resetsAt: iso(1000) }], at: 1 }, { meters: [five], at: 2 }));
  assert.deepEqual(out.meters[1], five);
});

test("a limit without a reset time takes the one another session knows, while its window is open", () => {
  const now = Date.now(), at = iso(now + HOUR);
  const mine = { meters: [{ label: "ctx", percent: 9 }, { label: "5h", percent: 41 }, { label: "7d", percent: 31, resetsAt: iso(now + 9 * HOUR) }] };
  const from = (resetsAt) => ({ meters: [{ label: "ctx", percent: 1, resetsAt }, { label: "5h", percent: 2, resetsAt }, { label: "7d", percent: 3, resetsAt }] });
  const want = structuredClone(mine); want.meters[1].resetsAt = at;
  assert.deepEqual(plain(B.withKnownResets(mine, from(at), now)), want, "its own reading and reset times stay");
  assert.deepEqual(plain(B.withKnownResets(mine, from(iso(now - 1)), now)), mine, "a window that ended says nothing of the next");
  assert.deepEqual(plain(B.withKnownResets(mine, null, now)), mine);
  assert.equal(B.withKnownResets(null, from(at), now), null);
});

test("the lookup prints the newest file and the newest one with a reset time", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-newest-"));
  const run = (d) => execFileSync("sh", ["-c", B.NEWEST_SH, "sh", d], { encoding: "utf8" });
  const put = (name, text, t) => { fs.writeFileSync(path.join(dir, name), text); fs.utimesSync(path.join(dir, name), t, t); };
  try {
    assert.equal(run(dir), "\x1e");
    put("t1.json", '{"n":1,"resetsAt":"a"}', 100);
    put("t2.json", '{"n":2,"resetsAt":"b"}', 200);
    put("t3.json", '{"n":3}', 300);
    assert.equal(run(dir), '{"n":3}\x1e{"n":2,"resetsAt":"b"}');
    assert.equal(run(path.join(dir, "none")), "");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const info = (five, week) => ({ model: "claude-opus-5-6", effort: "high", window: 1000000, at: Date.now(), meters: [{ label: "ctx", percent: 10 }, { label: "5h", percent: 67, ...five }, { label: "7d", percent: 26, ...week }] });

test("the bar shows the countdown for 5h only", () => {
  const h = harness();
  h.bar.info = info({ resetsAt: iso(Date.now() + HOUR + 42 * MIN) }, { resetsAt: iso(Date.now() + 48 * HOUR) });
  assert.match(h.text(), /5h 67% · 1h 42m 7d 26%$/);
  h.bar.info = info({ resetsAt: iso(Date.now() - 1000) });
  assert.match(h.text(), /5h 0% · reset 7d 26%$/);
});

test("without reset times the bar is as before; a narrow bar still hides 5h", () => {
  const h = harness();
  h.bar.info = info();
  assert.match(h.text(), /ctx 10% 5h 67% 7d 26%$/);
  h.bar.info = info({ resetsAt: iso(Date.now() + HOUR) });
  h.bar.width = 800;
  assert.match(h.text(), /ctx 10%$/);
});

test("an idle bar is redrawn when the countdown moves, and only then", () => {
  const h = harness();
  // The loader's realm has its own Date: move the reset time instead of the clock.
  h.bar.info = info({ resetsAt: iso(Date.now() + 10.5 * MIN) });
  assert.match(h.text(), /· 11m 7d/);
  h.bar.tick(h.cx);
  assert.equal(h.notified(), 0);
  h.bar.info.meters[1].resetsAt = iso(Date.now() + 9.5 * MIN);
  h.bar.tick(h.cx);
  assert.equal(h.notified(), 1);
  assert.match(h.text(), /· 10m 7d/);
  h.bar.info.meters[1].resetsAt = iso(Date.now() - MIN);
  h.bar.tick(h.cx);
  assert.equal(h.notified(), 2);
  assert.match(h.text(), /5h 0% · reset/);
});

test("the card shows when 5h and 7d reset, and is taller for it", () => {
  const today = new Date(); today.setHours(23, 59, 30, 0);
  const i = info({ resetsAt: today.toISOString() }, { resetsAt: iso(Date.now() + 48 * HOUR) });
  const h = harness({ kind: "claude", info: i, router: null });
  assert.match(h.text(), /5h 67% resets 23:59 7d 26% resets (Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d:\d\d updated/);
  assert.equal(h.bar.claudeCardHeight(i, null) - h.bar.claudeCardHeight(info(), null), 2 * 17);
});

// ── the plugin ─────────────────────────────────────────────────────────────────────────

test("the plugin writes each limit's reset time, and leaves it out when there is none", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../../services/session-bar/claude-plugin/hooks/register.tsx"), "utf8");
  const label = /const limitLabel = \(kind: string\): string => (\{[\s\S]*?\n\})\n/.exec(src)[1];
  const body = /function metersOf\(usage: Usage\): Meter\[\] \{([\s\S]*?)\n\}\n/.exec(src)[1].replace("(percent: number)", "(percent)");
  const metersOf = new Function("usage", `const limitLabel = (kind) => ${label}\n${body}`);
  const resetsAt = "2026-12-22T17:10:00.000Z";
  assert.deepEqual(metersOf({ context: { percent: 9.6 }, rateLimits: [{ kind: "five_hour", percentUsed: 66.7, resetsAt }, { kind: "seven_day", percentUsed: 120 }] }), [
    { label: "ctx", percent: 10 },
    { label: "5h", percent: 67, resetsAt },
    { label: "7d", percent: 100 },
  ]);
  assert.deepEqual(metersOf({ context: {}, rateLimits: [] }), []);
});

test("the marketplace file points at the plugin, and its types file exists", () => {
  const root = path.resolve(__dirname, "..", "..");
  const m = JSON.parse(fs.readFileSync(path.join(root, ".claude-plugin", "marketplace.json"), "utf8"));
  const p = m.plugins.find((x) => x.name === "session-bar");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, p.source, ".claude-plugin", "plugin.json"), "utf8"));
  assert.equal(manifest.name, p.name);
  assert.ok(fs.existsSync(path.join(root, p.source, manifest.types)));
});
