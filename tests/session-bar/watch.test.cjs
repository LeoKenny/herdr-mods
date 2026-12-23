// session-bar watches the shown repo's folder and no other: Herdr has 64 watches for all mods.

const { test } = require("node:test");
const assert = require("node:assert");
const { load, mod } = require("../support/load.cjs");

function harness() {
  const open = new Map(); // folder -> how many watches wait on it
  const fire = {};
  const { SessionBar } = load(mod("session-bar", "main.js"), ["SessionBar"], {
    View: class {},
    watchFolder: (dir) => {
      open.set(dir, (open.get(dir) ?? 0) + 1);
      let end;
      const p = new Promise((r) => (end = (v) => { open.set(dir, open.get(dir) - 1); r(v); }));
      p.cancel = () => end([]);
      fire[dir] = () => end([dir]);
      return p;
    },
  });
  const bar = new SessionBar();
  let refreshed = 0;
  bar.refresh = () => refreshed++;
  const cx = { spawn: (f) => void f(cx) };
  const waiting = () => Object.fromEntries([...open].filter(([, n]) => n));
  return { bar, cx, waiting, fire, refreshed: () => refreshed };
}
const settle = () => new Promise((r) => setImmediate(r));

test("going back and forth between two repos leaves one watch", async () => {
  const h = harness();
  for (let i = 0; i < 5; i++) {
    h.bar.watchRepo("/a", null, h.cx);
    h.bar.watchRepo("/b", null, h.cx);
    await settle();
  }
  assert.deepEqual(h.waiting(), { "/b": 1 });
  assert.equal(h.refreshed(), 0);
  h.fire["/b"]();
  await settle();
  assert.equal(h.refreshed(), 1);
  assert.deepEqual(h.waiting(), { "/b": 1 });
});

test("a folder that is no repo, or a repo on another machine, ends the watch", async () => {
  const h = harness();
  h.bar.watchRepo("/a", null, h.cx);
  h.bar.watchRepo(null, null, h.cx);
  await settle();
  assert.deepEqual(h.waiting(), {});
  h.bar.watchRepo("/a", null, h.cx);
  h.bar.watchRepo("/a", "duat", h.cx);
  await settle();
  assert.deepEqual(h.waiting(), {});
});
