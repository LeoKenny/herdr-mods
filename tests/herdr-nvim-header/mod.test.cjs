// mods/herdr-nvim-header: the pane header mod. Its licence is herdr-nvim's (MIT, from upstream).
// pane-base.js and main.js must match the upstream snapshot, since the header is upstream's and
// the local changes are in services/herdr-nvim/local-changes.patch.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const MOD = path.join(ROOT, "mods", "herdr-nvim-header");
const UPSTREAM = path.join(ROOT, "services", "herdr-nvim", "upstream", "herdr-app", "mods", "herdr-nvim-header");

test("mod.json is a valid manifest with no place of its own", () => {
  const m = JSON.parse(fs.readFileSync(path.join(MOD, "mod.json"), "utf8"));
  assert.strictEqual(m.place, "none");
  assert.match(m.title, /herdr-nvim/);
});

test("main.js exports the header class, and pane-base.js is present", () => {
  const src = fs.readFileSync(path.join(MOD, "main.js"), "utf8");
  assert.match(src, /export default class Header extends Pane/);
  assert.ok(fs.existsSync(path.join(MOD, "pane-base.js")));
});

test("main.js and pane-base.js match the upstream commit the repo vendors", { skip: !fs.existsSync(UPSTREAM) }, () => {
  for (const f of ["main.js", "pane-base.js", "mod.json"]) {
    assert.ok(fs.readFileSync(path.join(MOD, f)).equals(fs.readFileSync(path.join(UPSTREAM, f))), `${f} is upstream's`);
  }
});

test("LICENSE is the upstream MIT licence, and NOTICE credits Herdr for pane-base.js", () => {
  assert.match(fs.readFileSync(path.join(MOD, "LICENSE"), "utf8"), /^MIT License/);
  assert.match(fs.readFileSync(path.join(MOD, "NOTICE"), "utf8"), /pane-base\.js is Herdr Desktop's shipped pane mod/);
  assert.ok(fs.existsSync(path.join(MOD, "LICENSE-herdr-desktop")));
});
