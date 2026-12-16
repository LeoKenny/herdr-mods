// mods/file-icons: its manifest, its licences and notice, and that every icon it names exists.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const MOD = path.resolve(__dirname, "..", "..", "mods", "file-icons");
const read = (f) => fs.readFileSync(path.join(MOD, f), "utf8");

test("mod.json sets place none: the mod has no pane of its own, it supplies icons", () => {
  assert.strictEqual(JSON.parse(read("mod.json")).place, "none");
});

test("LICENSE is Herdr Desktop's Apache-2.0 text, because the mod is based on Herdr's files mod", () => {
  assert.match(read("LICENSE"), /Apache License\s+Version 2\.0/);
});

test("NOTICE credits Herdr Desktop and Material Icon Theme, and names the icons' licence file", () => {
  const notice = read("NOTICE");
  assert.match(notice, /Herdr Desktop/);
  assert.match(notice, /Material Icon Theme/);
  assert.match(notice, /LICENSE-material-icon-theme\.txt/);
  assert.ok(fs.existsSync(path.join(MOD, "LICENSE-material-icon-theme.txt")));
});

test("every icon id in icons.js has its SVG, and every folder id has an open variant", () => {
  const src = read("icons.js");
  const table = JSON.parse(src.split("\n").slice(1).join("\n").replace(/^export default\s*/, "").replace(/;\s*$/, ""));
  const ids = new Set();
  for (const section of [table, table.light]) {
    for (const k of ["fileNames", "fileExtensions", "folderNames"]) {
      for (const v of Object.values(section[k] ?? {})) ids.add(v);
    }
  }
  const missing = [...ids].filter((id) => !fs.existsSync(path.join(MOD, "icons", `${id}.svg`)));
  assert.deepStrictEqual(missing, []);
  const folderIds = new Set(Object.values(table.folderNames));
  const noOpen = [...folderIds].filter((id) => !fs.existsSync(path.join(MOD, "icons", `${id}-open.svg`)));
  assert.deepStrictEqual(noOpen, [], "every folder icon has an open variant");
});

test("the three glyphs the tree uses for folders and arrows are present", () => {
  for (const f of ["folder.svg", "file.svg", "chevron-right.svg", "chevron-down.svg"]) {
    const exists = fs.existsSync(path.join(MOD, f)) || fs.existsSync(path.join(MOD, "icons", f));
    assert.ok(exists, `${f} exists`);
  }
});
