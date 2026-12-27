// herdr-nvim's controller (sync.js): a file link clicked in a tab on another machine, which nvim-links
// sends as `herdr-nvim.open:<tab>:<file>`, also while the controller does something else.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const TAB = "duat/t1", FILE = "/w/a b:c.md:3";

// A controller that got `command`. Its waits pass only when `wait` is called.
function controller(command, { spaces = [{ id: "duat/s1", tabs: [{ id: TAB }] }], answer = '{"terminal":"duat/t9"}' } = {}) {
  const log = { nvim: [], ran: [], told: [] }, sleeping = [], loops = [];
  const commands = [command];
  const { Sync } = load(mod("herdr-nvim", "sync.js"), ["Sync"], {
    decodeURIComponent, terminals: () => [], spaces: () => spaces, focused: () => ({ tab: "t5" }),
    treeMode: async () => null, filesButton() {}, notify: (n) => log.told.push(n.body),
    nextCommand: () => (commands.length ? Promise.resolve(commands.shift()) : new Promise(() => {})),
    nvim: async (...args) => (log.nvim.push(args), answer),
    run: (...args) => log.ran.push(args),
  });
  const cx = { notify() {}, sleep: () => new Promise((go) => sleeping.push(go)), spawn: (fn) => loops.push(fn) };
  const sync = new Sync(cx);
  const settle = () => new Promise((go) => setImmediate(go));
  return { sync, log, settle, start: () => { loops[1](cx); return settle(); }, wait: () => { sleeping.splice(0).forEach((go) => go()); return settle(); } };
}
const link = `open:${TAB}:${encodeURIComponent(FILE)}`;

test("a link opens nvim once in its tab and gives it the keyboard, though another tab is on screen", async () => {
  const { sync, log, start } = controller(link);
  await start();
  assert.deepEqual(log.nvim, [["open", ["--no-focus", FILE], { space: "duat/s1", tab: TAB, terminal: null, cwd: null }]]);
  assert.deepEqual(log.ran, [["pane.focus", { terminal: "duat/t9" }]]);
  assert.equal(sync.busy, false);
  assert.equal(sync.tabState(TAB).expect.opened, "duat/t9");
});

test("a link clicked during another action waits for it", async () => {
  const { sync, log, start, wait } = controller(link);
  sync.busy = true;
  await start();
  await wait();
  assert.deepEqual(log.nvim, []);
  sync.busy = false;
  await wait();
  assert.equal(log.nvim.length, 1);
  assert.deepEqual(log.told, []);
});

test("a link in a tab that is gone says so, and one that nvim can't open leaves the controller free", async () => {
  const gone = controller(link, { spaces: [] });
  await gone.start();
  assert.deepEqual([gone.log.nvim, gone.log.told], [[], [`No tab ${TAB} for ${FILE}.`]]);
  const failed = controller(link, { answer: null });
  await failed.start();
  assert.deepEqual([failed.sync.busy, failed.log.ran], [false, []]);
});
