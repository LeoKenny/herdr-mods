const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

async function load() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stats-"));
  fs.copyFileSync(path.resolve("mods/server-status/stats.js"), path.join(dir, "stats.mjs"));
  return import(pathToFileURL(path.join(dir, "stats.mjs")));
}
const typo = '["local","duat","dgx01",]';

test("add throws on a typo", async () => { const S = await load(); assert.throws(() => S.addHost(typo, "new"), /JSON/i); });
test("remove throws on a typo", async () => { const S = await load(); assert.throws(() => S.removeHost(typo, "duat"), /JSON/i); });
test("missing and blank files are only local", async () => {
  const S = await load();
  for (const t of [undefined, null, "", " \n"]) assert.equal(S.addHost(t, "duat"), '["local","duat"]');
});
test("valid files work as before", async () => {
  const S = await load();
  assert.equal(S.addHost('["local"]', "duat"), '["local","duat"]');
  assert.equal(S.removeHost('["local","duat"]', "duat"), '["local"]');
  assert.deepEqual(S.readHosts(typo), ["local"]);
});
