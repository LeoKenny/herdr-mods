// The herdr-nvim Lua app kept in services/herdr-nvim/app: every module the plugin
// requires is there, and the installer parses. Lua itself is not run here.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const APP = path.resolve(__dirname, "..", "..", "services", "herdr-nvim", "app");

test("every module the plugin requires exists under lua/", () => {
  const plugin = fs.readFileSync(path.join(APP, "plugin", "herdr-nvim.lua"), "utf8");
  const mods = [...plugin.matchAll(/require\("herdr-nvim\.([\w.]+)"\)/g)].map((m) => m[1]);
  assert.ok(mods.length > 0, "the plugin requires something");
  for (const m of mods) {
    assert.ok(fs.existsSync(path.join(APP, "lua", "herdr-nvim", `${m}.lua`)), m);
  }
});

test("the installer parses", () => {
  execFileSync("sh", ["-n", path.join(APP, "bin", "install-nvim.sh")]);
});

test("the app has its stamp", () => {
  assert.match(fs.readFileSync(path.join(APP, "runtime-stamp"), "utf8").trim(), /^[0-9a-f]{16}$/);
});
