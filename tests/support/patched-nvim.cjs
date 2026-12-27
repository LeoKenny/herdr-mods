// herdr-nvim as it is installed: upstream with services/herdr-nvim/local-changes.patch applied, as
// someone would, at its root. A temporary copy of its mods and Lua, removed when the tests end.

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SERVICE = path.resolve(__dirname, "..", "..", "services", "herdr-nvim");
const UPSTREAM = path.join(SERVICE, "upstream");

function patchedUpstream() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "nvim-patch-"));
  process.on("exit", () => fs.rmSync(work, { recursive: true, force: true }));
  for (const dir of [path.join("herdr-app", "mods"), "lua"])
    fs.cpSync(path.join(UPSTREAM, dir), path.join(work, dir), { recursive: true });
  const r = spawnSync("patch", ["-p1", "-s", "-i", path.join(SERVICE, "local-changes.patch")], { cwd: work, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return work;
}

module.exports = { patchedUpstream, UPSTREAM };
