// herdr-nvim's local patch, file names with `$NAME`: the tree's file operations (upstream's Lua
// plus the patch) in headless nvim. `$HM_OTHER.txt` is a
// file's real name; expanded as a variable it would be `other.txt`, another file beside it.
// Skips without nvim.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeSandbox, have } = require("../support/sandbox.cjs");
const { patchedUpstream } = require("../support/patched-nvim.cjs");

// Its full path: the sandbox's PATH holds only the system's folders.
const NVIM = have("nvim") ? spawnSync("sh", ["-c", "command -v nvim"], { encoding: "utf8" }).stdout.trim() : null;
const skip = !NVIM;
const LUA = skip ? null : path.join(patchedUpstream(), "lua");

const DOLLAR = "$HM_OTHER.txt";
const OTHER = "other.txt";

// Opens `open`, runs `requests` through fs.lua, and says what it answered and which buffers are left.
const RUNNER = `
local input = vim.json.decode(table.concat(vim.fn.readfile(arg[1]), "\\n"))
package.path = input.lua .. "/?.lua;" .. input.lua .. "/?/init.lua;" .. package.path
local fs = require("herdr-nvim.fs")
vim.o.hidden = true
for _, file in ipairs(input.open) do vim.cmd.edit(vim.fn.fnameescape(file)) end
local answers = {}
for _, request in ipairs(input.requests) do
  table.insert(answers, vim.json.decode(fs.run(vim.json.encode(request))))
end
local buffers = {}
for _, buf in ipairs(vim.api.nvim_list_bufs()) do
  local name = vim.api.nvim_buf_get_name(buf)
  if name ~= "" then table.insert(buffers, name) end
end
io.write(vim.json.encode({ answers = answers, buffers = buffers }))
`;

let sb, root;
beforeEach(() => {
  sb = makeSandbox("nvim-fs");
  root = path.join(fs.realpathSync(sb.root), "w");
  fs.mkdirSync(path.join(root, "sub"), { recursive: true });
  fs.writeFileSync(path.join(sb.root, "run.lua"), RUNNER);
});
afterEach(() => sb.cleanup());

const at = (...names) => path.join(root, ...names);
const write = (name, text) => fs.writeFileSync(at(name), `${text}\n`);
const read = (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), "utf8").trim() : null);
const both = () => (write(DOLLAR, "dollar"), write(OTHER, "other"));

// Runs the requests (each with the root) and fails on any refusal.
function nvim(requests, open = []) {
  const input = path.join(sb.root, "input.json");
  fs.writeFileSync(input, JSON.stringify({ lua: LUA, open, requests: requests.map((r) => ({ root, ...r })) }));
  const r = sb.run(NVIM, ["--headless", "--noplugin", "-u", "NONE", "-i", "NONE", "-n", "-l", path.join(sb.root, "run.lua"), input],
    { HM_OTHER: "other" });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  for (const a of out.answers) assert.strictEqual(a.error, undefined, a.error);
  return { answers: out.answers, buffers: [...out.buffers].sort() };
}

test("create makes the file of that name, not the one the variable names", { skip }, () => {
  write(OTHER, "other");
  const { answers, buffers } = nvim([{ op: "create", path: at(DOLLAR) }]);
  assert.strictEqual(answers[0].path, at(DOLLAR));
  assert.strictEqual(read(DOLLAR), "");
  assert.strictEqual(read(OTHER), "other");
  assert.deepStrictEqual(buffers, [at(DOLLAR)]);
});

test("rename from such a name moves that file and its buffer", { skip }, () => {
  both();
  const { buffers } = nvim([{ op: "rename", path: at(DOLLAR), to: at("new.txt") }], [at(OTHER), at(DOLLAR)]);
  assert.strictEqual(read("new.txt"), "dollar");
  assert.strictEqual(read(DOLLAR), null);
  assert.strictEqual(read(OTHER), "other");
  assert.deepStrictEqual(buffers, [at("new.txt"), at(OTHER)]);
});

test("rename to such a name makes that name", { skip }, () => {
  write("a.txt", "a");
  write(OTHER, "other");
  nvim([{ op: "rename", path: at("a.txt"), to: at(DOLLAR) }]);
  assert.strictEqual(read(DOLLAR), "a");
  assert.strictEqual(read("a.txt"), null);
  assert.strictEqual(read(OTHER), "other");
});

test("move into a folder moves that file", { skip }, () => {
  both();
  nvim([{ op: "move", paths: [at(DOLLAR)], dir: at("sub") }]);
  assert.strictEqual(read(path.join("sub", DOLLAR)), "dollar");
  assert.strictEqual(read(DOLLAR), null);
  assert.strictEqual(read(OTHER), "other");
});

test("copy, to a name and into a folder, copies that file", { skip }, () => {
  both();
  nvim([
    { op: "copy", path: at(DOLLAR), to: at("copy.txt") },
    { op: "copy_into", paths: [at(DOLLAR)], dir: at("sub") },
  ]);
  assert.strictEqual(read("copy.txt"), "dollar");
  assert.strictEqual(read(path.join("sub", DOLLAR)), "dollar");
  assert.strictEqual(read(DOLLAR), "dollar");
  assert.strictEqual(read(OTHER), "other");
});

test("delete removes that file and its buffer only", { skip }, () => {
  both();
  const { buffers } = nvim([{ op: "delete", paths: [at(DOLLAR)] }], [at(OTHER), at(DOLLAR)]);
  assert.strictEqual(read(DOLLAR), null);
  assert.strictEqual(read(OTHER), "other");
  assert.deepStrictEqual(buffers, [at(OTHER)]);
});

test("delete of a folder with such a name leaves the other folder", { skip }, () => {
  for (const dir of ["$HM_OTHER", "other"]) {
    fs.mkdirSync(at(dir));
    write(path.join(dir, "in.txt"), dir);
  }
  nvim([{ op: "delete", paths: [at("$HM_OTHER")] }]);
  assert.strictEqual(fs.existsSync(at("$HM_OTHER")), false);
  assert.strictEqual(read(path.join("other", "in.txt")), "other");
});

test("yank and paste copy that file", { skip }, () => {
  both();
  nvim([{ op: "yank", paths: [at(DOLLAR)] }, { op: "paste", dir: at("sub") }]);
  assert.deepStrictEqual(fs.readdirSync(at("sub")), [DOLLAR]);
  assert.strictEqual(read(path.join("sub", DOLLAR)), "dollar");
  assert.strictEqual(read(OTHER), "other");
});

// The tree shows a link to a folder as a folder: what it does to that row is done to the link.
test("delete and rename of a link to a folder leave the folder and its files", { skip }, () => {
  write(path.join("sub", "in.txt"), "in");
  for (const link of ["one", "two"]) fs.symlinkSync(at("sub"), at(link));
  nvim([{ op: "delete", paths: [at("one")] }, { op: "rename", path: at("two"), to: at("three") }]);
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ["sub", "three"]);
  assert.strictEqual(fs.readlinkSync(at("three")), at("sub"));
  assert.strictEqual(read(path.join("sub", "in.txt")), "in");
});
