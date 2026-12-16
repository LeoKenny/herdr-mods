// Loads a mod's ES module source for tests under plain `node --test`, without
// Herdr. The imports (herdr, gpui-kit, gpui-base, sibling files) are dropped and
// the names they bring in are passed as `globals`; `export` keywords are dropped
// too. Only the pure parts of a mod can be run this way: anything that needs the
// app is replaced by a stub from the test.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const MOD = path.resolve(__dirname, "..", "..", "mods");

function source(file) {
  return fs
    .readFileSync(file, "utf8")
    .replace(/^import\s[\s\S]*?;\n/gm, "")
    .replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm, "")
    .replace(/^export\s+default\s+(?=\{)/gm, "const __default = ")
    .replace(/^export\s+default\s+/gm, "")
    .replace(/^export\s+/gm, "");
}

// Throws a SyntaxError when the file does not parse as a module body.
function check(file) {
  new vm.Script(source(file), { filename: file });
}

// Runs the file and returns `names` (top-level functions, classes and consts,
// exported or not) as an object. `globals` stand in for what the file imports.
function load(file, names = [], globals = {}) {
  const context = vm.createContext({ ...globals, console });
  const code = `${source(file)}\n;({ ${names.join(", ")} })`;
  return vm.runInContext(code, context, { filename: file });
}

// A mod's file, by mod folder and file name: mod("nvim-links", "link.js").
const mod = (...parts) => path.join(MOD, ...parts);

module.exports = { check, load, mod, MOD };
