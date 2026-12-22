// session-bar for a pane on another machine: the Claude info file, the router's file and
// Claude Code's settings are read on that machine (readTextFile with `on`), under that
// machine's home, by the terminal's bare id. A local pane reads here, as before.

const { test } = require("node:test");
const assert = require("node:assert");
const { load, mod } = require("../support/load.cjs");

const INFO = { model: "claude-opus-5-5", effort: "xhigh", window: 1000000, meters: [{ label: "ctx", percent: 14 }, { label: "5h", percent: 13 }, { label: "7d", percent: 13 }] };

function harness({ terminal, files = {}, remoteHome = "/home/r", newest = null }) {
  const reads = [], execs = [];
  const B = load(mod("session-bar", "main.js"), ["SessionBar", "terminalOn", "withFreshLimits"], {
    View: class {},
    div: () => ({}), svg: () => ({}), v_flex: () => ({}), h_flex: () => ({}),
    spaces: () => [{ active: true, machine: terminal.includes("/") ? terminal.split("/")[0] : null }],
    panes: () => [{ pane: "p1", terminal, app: "claude-code", cwd: "/w" }],
    focused: () => ({ pane: "p1" }),
    exec: async (cmd, args, opts) => {
      execs.push({ cmd, args, on: opts?.on ?? null });
      if (args[1]?.includes("ls -t")) return { code: 0, stdout: newest ? JSON.stringify(newest) : "", stderr: "" };
      return { code: 0, stdout: remoteHome, stderr: "" };
    },
    readTextFile: async (path, opts) => {
      const on = opts?.on ?? null;
      reads.push({ path, on });
      const text = files[`${on ?? ""}:${path}`];
      if (text === undefined) throw new Error("no such file");
      return text;
    },
    watchFolder: () => new Promise(() => {}), theme: () => ({}),
    home: () => "/home/u", layout: () => ({}), props: () => ({}), run: () => {},
    notify: () => {}, openOverlay: () => {}, closeOverlay: () => {}, setShared: () => {},
  });
  const bar = new B.SessionBar();
  bar.homes = {}; bar.routerPlugins = {}; bar.newest = {};
  let notified = 0;
  const pending = [];
  const cx = { spawn: (f) => pending.push(f(cx)), notify: () => notified++, timer: { every: () => {} } };
  const settle = async () => { while (pending.length) await pending.shift(); };
  return { B, bar, cx, reads, execs, settle, notified: () => notified };
}

test("terminalOn splits a remote terminal into machine and bare id", () => {
  const { B } = harness({ terminal: "t1" });
  assert.deepEqual(JSON.parse(JSON.stringify(B.terminalOn("duat/t10k"))), { machine: "duat", id: "t10k" });
  assert.deepEqual(JSON.parse(JSON.stringify(B.terminalOn("t7n"))), { machine: null, id: "t7n" });
  assert.deepEqual(JSON.parse(JSON.stringify(B.terminalOn(null))), { machine: null, id: null });
});

test("a remote Claude pane reads its info on that machine, under its home, by bare id", async () => {
  const h = harness({
    terminal: "duat/t10k",
    files: { "duat:/home/r/.local/state/herdr-session-bar/t10k.json": JSON.stringify(INFO) },
  });
  h.bar.readInfo(h.cx);
  await h.settle();
  assert.equal(h.bar.info?.model, "claude-opus-5-5");
  assert.equal(h.bar.info.meters.length, 3);
  assert.ok(h.reads.some((r) => r.on === "duat" && r.path === "/home/r/.local/state/herdr-session-bar/t10k.json"));
  assert.ok(h.reads.every((r) => r.on === "duat"), "nothing for a remote pane is read here");
  assert.ok(h.execs.some((e) => e.on === "duat" && e.args[1].includes("HOME")), "the home is asked of the remote shell");
  assert.ok(h.notified() > 0);
});

test("the remote home is asked once and kept", async () => {
  const h = harness({ terminal: "duat/t10k", files: { "duat:/home/r/.local/state/herdr-session-bar/t10k.json": JSON.stringify(INFO) } });
  h.bar.readInfo(h.cx); await h.settle();
  h.bar.readInfo(h.cx); await h.settle();
  assert.equal(h.execs.filter((e) => e.args[1].includes("HOME")).length, 1);
});

test("an unchanged remote file does not redraw the bar on every poll", async () => {
  const h = harness({ terminal: "duat/t10k", files: { "duat:/home/r/.local/state/herdr-session-bar/t10k.json": JSON.stringify(INFO) } });
  h.bar.readInfo(h.cx); await h.settle();
  const n = h.notified();
  h.bar.readInfo(h.cx); await h.settle();
  assert.equal(h.notified(), n);
});

test("the router plugin's switch is read from the remote machine's Claude settings", async () => {
  const h = harness({
    terminal: "duat/t10k",
    files: {
      "duat:/home/r/.local/state/herdr-session-bar/t10k.json": JSON.stringify(INFO),
      "duat:/home/r/.claude/settings.json": JSON.stringify({ enabledPlugins: { "cc-model-router@x": true } }),
    },
  });
  h.bar.readInfo(h.cx); await h.settle();
  assert.equal(h.bar.routerPlugins.duat, true);
  assert.equal(h.bar.routerPlugin, true, "the focused pane's machine decides");
});

test("a local pane still reads here, with no machine", async () => {
  const h = harness({ terminal: "t7n", files: { ":/home/u/.local/state/herdr-session-bar/t7n.json": JSON.stringify(INFO) } });
  h.bar.readInfo(h.cx); await h.settle();
  assert.equal(h.bar.info?.model, "claude-opus-5-5");
  assert.ok(h.reads.every((r) => r.on === null));
  assert.equal(h.execs.filter((e) => e.args[1].includes("HOME")).length, 0);
});

// ── the account's limits from the machine's newest file ────────────────────────────────

const plain = (x) => JSON.parse(JSON.stringify(x));
const M = (ctx, h5, d7) => [ctx === null ? null : { label: "ctx", percent: ctx }, { label: "5h", percent: h5 }, { label: "7d", percent: d7 }].filter(Boolean);

test("withFreshLimits takes 5h and 7d from a newer file and keeps this session's ctx", () => {
  const { B } = harness({ terminal: "t1" });
  const out = plain(B.withFreshLimits({ model: "m", meters: M(40, 2, 82), at: 100 }, { meters: M(10, 13, 18), at: 200 }));
  assert.deepEqual(out.meters, M(40, 13, 18));
  assert.equal(out.limitsAt, 200);
  assert.equal(out.at, 100, "the session's own time stays");
});

test("withFreshLimits leaves the info alone when its own file is the newest, or the newer has no limits", () => {
  const { B } = harness({ terminal: "t1" });
  const info = { meters: M(40, 2, 82), at: 300 };
  assert.deepEqual(plain(B.withFreshLimits(info, { meters: M(10, 13, 18), at: 200 })), plain(info));
  assert.deepEqual(plain(B.withFreshLimits(info, { meters: M(10, 13, 18), at: 300 })), plain(info));
  const older = { meters: M(40, 2, 82), at: 100 };
  assert.deepEqual(plain(B.withFreshLimits(older, { meters: [{ label: "ctx", percent: 5 }], at: 200 })), plain(older));
  assert.equal(B.withFreshLimits(null, { meters: M(1, 2, 3), at: 1 }), null);
  assert.deepEqual(plain(B.withFreshLimits(older, null)), plain(older));
});

test("withFreshLimits adds limits a file never had (a session with only ctx)", () => {
  const { B } = harness({ terminal: "t1" });
  const out = plain(B.withFreshLimits({ meters: [{ label: "ctx", percent: 25 }], at: 100 }, { meters: M(9, 13, 18), at: 200 }));
  assert.deepEqual(out.meters, M(25, 13, 18));
});

test("an idle remote session shows the limits of the machine's newest file", async () => {
  const h = harness({
    terminal: "duat/t10h",
    files: { "duat:/home/r/.local/state/herdr-session-bar/t10h.json": JSON.stringify({ ...INFO, meters: M(null, 2, 82), at: 100 }) },
    newest: { ...INFO, meters: M(23, 18, 13), at: 500 },
  });
  h.bar.readInfo(h.cx); await h.settle();
  assert.deepEqual(plain(h.bar.info.meters), M(null, 18, 13));
  const look = h.execs.find((e) => e.args[1].includes("ls -t"));
  assert.equal(look.on, "duat", "the newest file is looked up on that machine");
  assert.equal(look.args[3], "/home/r/.local/state/herdr-session-bar");
});

test("a session on an older plugin gets the reset time another session's file knows", async () => {
  const resetsAt = new Date(Date.now() + 3600000).toISOString();
  const h = harness({ terminal: "duat/t10k", files: { "duat:/home/r/.local/state/herdr-session-bar/t10k.json": JSON.stringify({ ...INFO, at: 900 }) } });
  h.bar.newest.duat = { t: Date.now(), value: { newest: { ...INFO, at: 900 }, resets: { meters: [{ label: "5h", percent: 1, resetsAt }], at: 1 } } };
  h.bar.readInfo(h.cx); await h.settle();
  assert.deepEqual(plain(h.bar.info.meters), [INFO.meters[0], { ...INFO.meters[1], resetsAt }, INFO.meters[2]]);
});

test("the newest file is looked up at most every 20 seconds per machine", async () => {
  const h = harness({ terminal: "duat/t10k", files: { "duat:/home/r/.local/state/herdr-session-bar/t10k.json": JSON.stringify({ ...INFO, at: 900 }) }, newest: { ...INFO, at: 900 } });
  h.bar.readInfo(h.cx); await h.settle();
  h.bar.readInfo(h.cx); await h.settle();
  assert.equal(h.execs.filter((e) => e.args[1].includes("ls -t")).length, 1);
});
