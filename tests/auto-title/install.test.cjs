// mods/auto-title/install.sh with a local release directory (file:// URLs) instead of GitHub:
// the download, the SHA-256 check against SHA256SUMS, the desktop install, and the status the
// popup reads back (first line: the exit code, then the reason).
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { makeSandbox } = require("../support/sandbox.cjs");

const INSTALLER = path.resolve(__dirname, "..", "..", "mods", "auto-title", "install.sh");
const VERSION = "9.9.9";
const ASSET = "herdr-auto-title-linux-amd64";
const isLinuxX64 = process.platform === "linux" && process.arch === "x64";

let sb;
beforeEach(() => (sb = makeSandbox("auto-title")));
afterEach(() => sb.cleanup());

// A release folder laid out as GitHub's download URLs expect: download/v<version>/<asset>.
function release({ sha } = {}) {
  const rel = path.join(sb.root, "releases");
  const dir = path.join(rel, "download", `v${VERSION}`);
  fs.mkdirSync(dir, { recursive: true });
  // The fake binary logs what it's asked to do; `desktop install` is the step the mod runs.
  const bin = path.join(dir, ASSET);
  fs.writeFileSync(bin, '#!/bin/sh\necho "$0 $*" >> "$SANDBOX_LOG"\nexit 0\n');
  const digest = sha ?? crypto.createHash("sha256").update(fs.readFileSync(bin)).digest("hex");
  fs.writeFileSync(path.join(dir, "SHA256SUMS"), `${digest}  ${ASSET}\n`);
  return rel;
}

function installDir() {
  const d = path.join(sb.root, "install");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const run = (releases, dir) =>
  sb.run("sh", [INSTALLER, VERSION, dir], { HERDR_AUTO_TITLE_RELEASES: `file://${releases}` });

test("downloads, checks the SHA-256, runs desktop install and reports 0", { skip: !isLinuxX64 }, () => {
  const releases = release();
  const dir = installDir();
  const r = run(releases, dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`Downloading Auto Title ${VERSION}`));
  assert.ok(sb.calls().some((c) => c.endsWith(`${ASSET} desktop install`)), "desktop install ran");
  assert.deepStrictEqual(fs.readFileSync(path.join(dir, "status"), "utf8"), "0\n");
});

test("refuses a binary whose SHA-256 is not in SHA256SUMS, and reports 1 with the reason", { skip: !isLinuxX64 }, () => {
  const releases = release({ sha: "0".repeat(64) });
  const dir = installDir();
  const r = run(releases, dir);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, new RegExp(`${ASSET} does not match SHA256SUMS`));
  assert.deepStrictEqual(fs.readFileSync(path.join(dir, "status"), "utf8").split("\n").slice(0, 2), ["1", `${ASSET} does not match SHA256SUMS.`]);
  assert.ok(!sb.calls().some((c) => c.includes("desktop install")), "desktop install never ran");
});

test("reports the download failure when the release has no such version", { skip: !isLinuxX64 }, () => {
  const releases = release();
  const dir = installDir();
  const r = sb.run("sh", [INSTALLER, "0.0.1", dir], { HERDR_AUTO_TITLE_RELEASES: `file://${releases}` });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /The download of 0\.0\.1 failed\./);
  assert.strictEqual(fs.readFileSync(path.join(dir, "status"), "utf8").split("\n")[0], "1");
});
