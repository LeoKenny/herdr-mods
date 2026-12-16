// Every mod in mods/ has a readable mod.json, and every JavaScript file of it parses.
// This catches a broken edit before Herdr does; it does not run the mods.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const fs = require("node:fs");
const path = require("node:path");
const { check, MOD } = require("../support/load.cjs");

const mods = fs
  .readdirSync(MOD, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

const jsFiles = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile() && d.name.endsWith(".js") && !d.name.endsWith(".d.ts"))
    .map((d) => path.join(d.parentPath ?? d.path, d.name))
    .filter((f) => !f.includes(`${path.sep}node_modules${path.sep}`));

for (const name of mods) {
  const dir = path.join(MOD, name);

  test(`${name}: mod.json is valid JSON`, () => {
    const text = fs.readFileSync(path.join(dir, "mod.json"), "utf8");
    assert.equal(typeof JSON.parse(text), "object");
  });

  test(`${name}: every JavaScript file parses`, () => {
    for (const file of jsFiles(dir)) {
      assert.doesNotThrow(() => check(file), path.relative(MOD, file));
    }
  });
}

test("every mod folder has a mod.json", () => {
  for (const name of mods) {
    assert.ok(fs.existsSync(path.join(MOD, name, "mod.json")), `${name} has no mod.json`);
  }
});
