// The session-bar Claude Code plugin: its manifest and hooks are valid, and the
// module they point at exists.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const PLUGIN = path.resolve(__dirname, "..", "..", "services", "session-bar", "claude-plugin");
const json = (...p) => JSON.parse(fs.readFileSync(path.join(PLUGIN, ...p), "utf8"));

test("plugin.json names the plugin", () => {
  const p = json(".claude-plugin", "plugin.json");
  assert.equal(p.name, "session-bar");
  assert.match(p.version, /^\d+\.\d+\.\d+$/);
});

test("hooks.json points at a module that exists", () => {
  const h = json("hooks", "hooks.json");
  for (const m of h.modules) {
    assert.ok(fs.existsSync(path.join(PLUGIN, "hooks", m)), m);
  }
});

test("the types the mod reads exist", () => {
  assert.ok(fs.existsSync(path.join(PLUGIN, "types", "index.d.ts")));
  assert.equal(typeof json("tsconfig.json"), "object");
});
