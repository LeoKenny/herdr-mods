// filetree's icon table: the copy it uses is the file-icons one, and every icon
// it names is shipped as an SVG in mods/file-icons/icons.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "mods");
const ICONS = path.join(ROOT, "file-icons", "icons");

test("filetree's icons.js is byte-identical to file-icons'", () => {
  assert.ok(fs.readFileSync(path.join(ROOT, "filetree", "icons.js")).equals(
    fs.readFileSync(path.join(ROOT, "file-icons", "icons.js")),
  ));
});

test("every icon id the table names has an SVG", () => {
  const src = fs.readFileSync(path.join(ROOT, "file-icons", "icons.js"), "utf8");
  const json = src.slice(src.indexOf("{"), src.lastIndexOf("}") + 1);
  const table = JSON.parse(json);
  const ids = new Set();
  const walk = (v) => {
    if (typeof v === "string") ids.add(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(table);
  const missing = [...ids].filter((id) => !fs.existsSync(path.join(ICONS, `${id}.svg`)));
  assert.deepEqual(missing, [], `${missing.length} icon ids have no SVG`);
});
