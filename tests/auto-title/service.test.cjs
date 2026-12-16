// The version logic and the copy check of auto-title's service.js, with the
// app and the shell stubbed out.

const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const { load, mod } = require("../support/load.cjs");

const calls = [];
let execReply = async () => ({ code: 0, stdout: "", stderr: "" });
const globals = {
  platform: () => "linux",
  randomUUID: () => "uuid",
  exists: async () => false,
  mkdir: async () => {},
  readFile: async () => "",
  readdir: async () => [],
  unlink: async () => {},
  rmdir: async () => {},
  appHome: () => "/app",
  home: () => "/home/u",
  run: () => {},
  spaces: () => [],
  exec: (program, args) => {
    calls.push([program, args]);
    return execReply(program, args);
  },
};

const svc = load(
  mod("auto-title", "service.js"),
  ["VERSION", "older", "newest", "install", "supported", "installed", "parseCopy"],
  globals,
);

test("VERSION is a release number", () => {
  assert.match(svc.VERSION, /^\d+\.\d+\.\d+$/);
});

test("older compares release numbers part by part, not as text", () => {
  assert.equal(svc.older("0.22.2", "0.22.3"), true);
  assert.equal(svc.older("0.22.3", "0.22.3"), false);
  assert.equal(svc.older("0.9.0", "0.10.0"), true, "9 is older than 10");
  assert.equal(svc.older("1.0.0", "0.99.99"), false);
  assert.equal(svc.older("1.2", "1.3.0"), false, "not a release number: never older");
});

test("newest installs this mod's release unless the service found a newer one", () => {
  assert.equal(svc.newest(null), svc.VERSION);
  assert.equal(svc.newest({ version: svc.VERSION, running: true }), svc.VERSION);
  assert.equal(svc.newest({ version: svc.VERSION, running: true, latest: "99.0.0" }), "99.0.0");
  assert.equal(svc.newest({ version: svc.VERSION, running: true, latest: "0.0.1" }), svc.VERSION);
});

test("install refuses a version that is not a release number, before doing anything", async () => {
  calls.length = 0;
  await assert.rejects(svc.install("1.2", () => {}, async () => {}), /invalid/);
  assert.equal(calls.length, 0);
});

test("supported is true where the copy can be asked (linux here)", () => {
  assert.equal(svc.supported, true);
});

test("installed is null when no copy exists, and reads the copy's status when it does", async () => {
  execReply = async (program) => (program === "sh" ? { code: 0, stdout: "", stderr: "" } : { code: 0, stdout: "", stderr: "" });
  assert.equal(await svc.installed(), null);

  execReply = async (program) =>
    program === "sh"
      ? { code: 0, stdout: "/home/u/.local/share/herdr-auto-title/herdr-auto-title", stderr: "" }
      : { code: 0, stdout: '{"version":"0.22.1","running":true,"latest":"0.22.3"}', stderr: "" };
  assert.deepEqual(await svc.installed(), { version: "0.22.1", running: true, latest: "0.22.3" });
});

test("a copy that cannot say what it is fails loudly, never as 'not installed'", async () => {
  execReply = async (program) =>
    program === "sh"
      ? { code: 0, stdout: "/x/herdr-auto-title", stderr: "" }
      : { code: 0, stdout: '{"version":"0.22.1"}', stderr: "" };
  await assert.rejects(svc.installed(), /not a status/);
});
