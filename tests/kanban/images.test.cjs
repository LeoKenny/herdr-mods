// mods/kanban/images.js and store.js: images from a paste or a drop to a card, on this computer and on another
// machine. The files and the command are real, in a temporary home; `hc` is a stand-in that runs things here.

const { test, after } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { load, mod } = require("../support/load.cjs");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-images-"));
after(() => fs.rmSync(home, { recursive: true, force: true }));
const app = path.join(home, ".config", "herdr-app"), bin = path.join(home, ".local", "bin");
fs.mkdirSync(app, { recursive: true });
fs.mkdirSync(bin, { recursive: true });
fs.copyFileSync(path.join(__dirname, "..", "..", "services", "kanban", "kanban"), path.join(bin, "kanban"));
const program = (name, text) => fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
fs.chmodSync(path.join(bin, "kanban"), 0o755);
program("hc", '#!/bin/sh\necho "$@" >> "$HOME/hc.log"\nwhile [ "$1" != --on ]; do shift; done\nshift 2\nexec "$@"\n');

const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, LANG: "C.UTF-8" };
const exec = async (command, args = []) => {
  const r = spawnSync(command, args, { env, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const notes = [];
const base = { exec, appHome: () => app, notify: (n) => notes.push(n.body), setTimeout };
const board = load(mod("kanban", "board.js"), ["args", "localId", "readBoard"]);
const store = load(mod("kanban", "store.js"), ["change", "fetchImage", "kanban"], { ...base, ...board });
const images = load(mod("kanban", "images.js"), ["newBatch", "dropInto", "pasteInto", "attach", "dropBatch", "fetchShown", "PASTE"], { ...base, ...board, ...store });

const cx = { notify() {}, spawn: (f) => f(cx) };
const PNG = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.from(Array.from({ length: 256 }, (_, i) => i))]);
const file = (name, data = PNG) => (fs.writeFileSync(path.join(home, name), data), path.join(home, name));
const incoming = () => fs.readdirSync(path.join(app, "data", "kanban", "incoming"));
const add = (space) => store.change(space, board.args.add("Card", "ideas"));

for (const [where, space] of [["this computer", { id: "sp1" }], ["another machine", { id: "far/sp2", machine: "far" }]]) {
  test(`dropped files become images of a card on ${where}`, async () => {
    notes.length = 0;
    const batch = images.newBatch();
    images.dropInto(batch, [file("a shot.png"), file("notes.txt"), file("fake.png", "no image")], cx);
    const card = await images.attach(space, await add(space), batch);
    assert.equal(card.images.length, 1);
    assert.match(card.images[0].file, /^a-shot-[0-9a-f]{8}\.png$/);
    assert.equal(notes.length, 2); // the text is refused here, what only looks like an image by the command
    assert.deepEqual(incoming(), []);
    assert.deepEqual(fs.readFileSync(path.join(app, "data/kanban/images", board.localId(space), String(card.id), card.images[0].file)), PNG);
    const less = await store.change(space, board.args.removeImage(card.id, card.images[0].file));
    assert.equal(less.images.length, 0);
  });
}

test("the images of the open card come from another machine once, byte for byte", async () => {
  const space = { id: "far/sp3", machine: "far" }, batch = images.newBatch();
  images.dropInto(batch, [file("b.png")], cx);
  const card = await images.attach(space, await add(space), batch);
  const view = { space, openId: card.id, card: () => card, fetched: new Map() }, waits = [];
  const here = { notify() {}, spawn: (f) => waits.push(f(here)) };
  images.fetchShown(view, here);
  images.fetchShown(view, here);
  await Promise.all(waits);
  assert.equal(waits.length, 1);
  const [[at, state]] = [...view.fetched];
  assert.equal(state, "ready");
  assert.deepEqual(fs.readFileSync(path.join(app, at)), PNG);
});

test("a card that was typed and given up leaves no file", async () => {
  const batch = images.newBatch();
  images.dropInto(batch, [file("c.png")], cx);
  await images.dropBatch(batch);
  assert.deepEqual(incoming(), []);
});

test("a paste takes the clipboard's image, and says so when there is none", async () => {
  fs.writeFileSync(path.join(home, "clip"), PNG);
  // Not WSL's, whatever computer this runs on.
  program("grep", '#!/bin/sh\ncase "$*" in *microsoft*) exit 1;; esac\nexec /usr/bin/grep "$@"\n');
  program("wl-paste", '#!/bin/sh\n[ "$1" = --type ] && exec cat "$HOME/clip"\n[ -e "$HOME/clip" ] && echo image/png || echo text/plain\n');
  const batch = images.newBatch();
  images.pasteInto(batch, cx);
  await batch.busy;
  assert.equal(batch.items.length, 1);
  assert.deepEqual(fs.readFileSync(batch.items[0].path), PNG);
  await images.dropBatch(batch);
  fs.unlinkSync(path.join(home, "clip"));
  notes.length = 0;
  images.pasteInto(batch, cx);
  await batch.busy;
  assert.deepEqual([batch.items.length, notes.length], [0, 1]);
  assert.match(notes[0], /no image/);
  assert.deepEqual(incoming(), []);
});
