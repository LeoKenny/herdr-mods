// upstream/update.sh, against a local copy of the repo whose upstream is a local git repo, so no
// network is needed. The script clones its upstream URL; the test rewrites that URL in its copy.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { makeSandbox } = require("../support/sandbox.cjs");

const REPO = path.resolve(__dirname, "..", "..");

let sb, copy, upstream;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();

beforeEach(() => {
  sb = makeSandbox("update");
  // Our copy of the repo: what update.sh reads and writes.
  copy = path.join(sb.root, "repo");
  fs.mkdirSync(path.join(copy, "upstream"), { recursive: true });
  fs.cpSync(path.join(REPO, "upstream"), path.join(copy, "upstream"), { recursive: true });
  fs.cpSync(path.join(REPO, "mods", "better-sidebar"), path.join(copy, "mods", "better-sidebar"), { recursive: true });
  fs.cpSync(path.join(REPO, "tests", "better-sidebar"), path.join(copy, "tests", "better-sidebar"), { recursive: true });
  fs.copyFileSync(path.join(REPO, "upstream", "update.sh"), path.join(copy, "upstream", "update.sh"));
  // Upstream: a local repo with the same better-sidebar tree, at one commit.
  upstream = path.join(sb.root, "upstream-hm");
  fs.mkdirSync(upstream);
  git(upstream, "init", "-q", "-b", "main");
  fs.cpSync(path.join(REPO, "upstream", "better-sidebar"), path.join(upstream, "better-sidebar"), { recursive: true });
  fs.writeFileSync(path.join(upstream, "LICENSE"), "license\n");
  fs.writeFileSync(path.join(upstream, "NOTICE"), "notice\n");
  git(upstream, "add", "-A");
  git(upstream, "commit", "-q", "-m", "base");
  const base = git(upstream, "rev-parse", "HEAD");
  fs.writeFileSync(path.join(copy, "upstream", "COMMIT"), `${base}\n`);
  // Point the script's clone at the local upstream instead of GitHub.
  const scriptPath = path.join(copy, "upstream", "update.sh");
  fs.writeFileSync(scriptPath, fs.readFileSync(scriptPath, "utf8").replace("https://github.com/munza/herdr-mods", upstream));
});
afterEach(() => sb.cleanup());

test("with nothing new upstream, says so and changes nothing", () => {
  const before = fs.readFileSync(path.join(copy, "upstream", "COMMIT"), "utf8");
  const r = sb.run("sh", [path.join(copy, "upstream", "update.sh")]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /already at /);
  assert.strictEqual(fs.readFileSync(path.join(copy, "upstream", "COMMIT"), "utf8"), before);
});

test("a file only upstream added is added as is, and COMMIT moves on", () => {
  const scriptDir = path.join(copy, "upstream");
  const added = "better-sidebar/tests/new_feature.test.cjs";
  fs.writeFileSync(path.join(upstream, added), "// new upstream test\n");
  git(upstream, "add", "-A");
  git(upstream, "commit", "-qm", "upstream adds a test");
  const newHead = git(upstream, "rev-parse", "HEAD");
  const r = sb.run("sh", [path.join(scriptDir, "update.sh")]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /added +tests\/better-sidebar\/new_feature\.test\.cjs/);
  assert.strictEqual(
    fs.readFileSync(path.join(copy, "tests", "better-sidebar", "new_feature.test.cjs"), "utf8"),
    "// new upstream test\n",
  );
  assert.strictEqual(fs.readFileSync(path.join(scriptDir, "COMMIT"), "utf8").trim(), newHead);
});

test("a change both sides made is merged, or left as a conflict and reported", () => {
  const scriptDir = path.join(copy, "upstream");
  // Our side: a line added at the top of the mod's main.js.
  const ours = path.join(copy, "mods", "better-sidebar", "main.js");
  fs.writeFileSync(ours, "// our change\n" + fs.readFileSync(ours, "utf8"));
  // Upstream's side: a different line at the same top, so git merge-file must conflict.
  const theirs = path.join(upstream, "better-sidebar", "mods", "better-sidebar", "main.js");
  fs.writeFileSync(theirs, "// their change\n" + fs.readFileSync(theirs, "utf8"));
  git(upstream, "commit", "-qam", "upstream conflicting change");
  const r = sb.run("sh", [path.join(scriptDir, "update.sh")]);
  assert.strictEqual(r.status, 1, "a conflict stops with status 1");
  assert.match(r.stdout, /CONFLICT +mods\/better-sidebar\/main\.js/);
  assert.match(fs.readFileSync(ours, "utf8"), /<<<<<<< ours/, "conflict markers left in the file");
});
