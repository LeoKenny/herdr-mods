// server-status's stats.js: the probe's output as a sample, the history for the
// charts, the hosts file and the ssh calls. Pure, so it runs without the app.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const S = load(mod("server-status", "stats.js"), [
  "PROBE", "quote", "sshArgs", "hostName", "parse", "pct", "record", "runs", "thin",
  "gpuTotals", "size", "readHosts", "addHost", "removeHost", "hostEntry", "wait", "inUse", "BUSY",
]);
const MIB = 1024 * 1024;

const PROBE_OUTPUT = [
  "myhost",
  "8",
  "cpu  100 0 100 800 0 0 0 0 0 0",
  "cpu  150 0 150 900 0 0 0 0 0 0",
  "MemTotal:       16000000 kB",
  "MemAvailable:    4000000 kB",
  "gpu, 0, RTX 3090, 37, 2048, 24576",
].join("\n");

test("the probe's output becomes a sample: host, cores, CPU, memory and GPUs", () => {
  const s = S.parse(PROBE_OUTPUT);
  assert.equal(s.host, "myhost");
  assert.equal(s.cores, 8);
  assert.equal(s.cpu, 50, "busy 100 of 200 jiffies between the two readings");
  assert.deepEqual(s.mem, { used: 12000000 * 1024, total: 16000000 * 1024 });
  assert.deepEqual(s.gpus, [{ index: 0, name: "RTX 3090", util: 37, mem: { used: 2048 * MIB, total: 24576 * MIB } }]);
});

test("an empty or unreadable output gives no numbers rather than zeros", () => {
  const s = S.parse("");
  assert.equal(s.host, null);
  assert.equal(s.cores, null);
  assert.equal(s.cpu, null);
  assert.equal(s.mem, null);
  assert.deepEqual(s.gpus, []);
});

test("sizes read short: 62G, 512M, 1.5G, and a dash for nothing", () => {
  assert.equal(S.size(null), "–");
  assert.equal(S.size(62 * 1024 ** 3), "62G");
  assert.equal(S.size(512 * MIB), "512M");
  assert.equal(S.size(1.5 * 1024 ** 3), "1.5G");
});

test("the probe wait doubles after each miss, within its bounds", () => {
  assert.equal(S.wait(0, 5000, 60000), 5000);
  assert.equal(S.wait(1, 5000, 60000), 10000);
  assert.equal(S.wait(2, 5000, 60000), 20000);
  assert.equal(S.wait(10, 5000, 60000), 60000);
});

test("the hosts file: names, 'name via gateway', objects, and falling back to this computer", () => {
  assert.deepEqual(S.readHosts(null), ["local"]);
  assert.deepEqual(S.readHosts('["local","duat"]'), ["local", "duat"]);
  assert.deepEqual(S.readHosts('["dgx01 via hypnos"]'), ["dgx01 via hypnos"]);
  assert.deepEqual(S.readHosts('[{"host":"dgx01","via":"hypnos"}]'), ["dgx01 via hypnos"]);
  assert.deepEqual(S.readHosts('["bad name"]'), ["local"], "not a plain ssh name");
  assert.deepEqual(S.readHosts('["x via y via z"]'), ["local"], "two gateways are not allowed");
  assert.deepEqual(S.readHosts("not json"), ["local"]);
});

test("a host is added at the end once, and removed by name", () => {
  assert.equal(S.addHost(null, "duat"), '["local","duat"]');
  assert.equal(S.addHost('["local","duat"]', "duat"), '["local","duat"]');
  assert.equal(S.removeHost('["local","duat"]', "duat"), '["local"]');
});

test("a hosts file with a typo is not rewritten, so its servers are not lost", () => {
  const typo = '["local","duat","dgx01",]';
  assert.throws(() => S.addHost(typo, "new"), /hosts\.json is not valid JSON/);
  assert.throws(() => S.removeHost(typo, "duat"), /hosts\.json is not valid JSON/);
  assert.equal(S.addHost(" \n", "duat"), '["local","duat"]', "a blank file holds nothing to lose");
});

test("a server behind a gateway is reached through it, and shown by its own name", () => {
  const args = S.sshArgs("dgx01 via hypnos");
  assert.equal(args.at(-2), "hypnos");
  assert.match(args.at(-1), /'dgx01'/);
  assert.equal(S.hostName("dgx01 via hypnos"), "dgx01");
  const direct = S.sshArgs("duat");
  assert.equal(direct.at(-2), "duat");
  assert.match(direct.at(-1), /^sh -c '/);
});

test("the probe's quotes survive the trip through ssh", () => {
  assert.equal(S.quote("it's"), "'it'\\''s'");
});

test("history runs break where a gap of more than the limit falls", () => {
  const history = [{ at: 0, cpu: 1 }, { at: 1000, cpu: 2 }, { at: 5000, cpu: 3 }];
  assert.deepEqual(S.runs(history, (h) => h.cpu, 2000), [[[0, 1], [1000, 2]], [[5000, 3]]]);
});

test("points are thinned to their mean per step of x", () => {
  assert.deepEqual(S.thin([[0, 10], [1, 20], [10, 30]], 10), [[0.5, 15], [10, 30]]);
});

test("the history keeps samples as percentages and drops the old ones", () => {
  const sample = { cpu: 5, mem: { used: 1, total: 2 }, gpus: [{ util: 3, mem: { used: 1, total: 4 } }] };
  assert.deepEqual(S.record([{ at: 0, cpu: 9, mem: 9, gpus: [] }], sample, 2000, 1000), [
    { at: 2000, cpu: 5, mem: 50, gpus: [{ util: 3, mem: 25 }] },
  ]);
});

test("a GPU is in use when it is working or holds memory; the totals follow", () => {
  assert.equal(S.inUse({ util: 9, mem: null }), false);
  assert.equal(S.inUse({ util: 10, mem: null }), true);
  assert.equal(S.inUse({ util: 0, mem: { used: 10, total: 100 } }), true, "memory held counts");
  const t = S.gpuTotals([
    { util: 50, mem: { used: 1, total: 2 } },
    { util: null, mem: null },
  ]);
  assert.equal(t.util, 50);
  assert.equal(t.busy, 1);
  assert.equal(t.share, 50);
  assert.deepEqual(t.mem, { used: 1, total: 2 });
});
