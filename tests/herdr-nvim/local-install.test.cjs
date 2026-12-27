// services/herdr-nvim/install.sh: upstream's Herdr app install, run from a temporary copy of
// upstream/ with local-changes.patch applied. It runs here on a copy of services/herdr-nvim in a
// sandbox, with a fake cargo, herdr-app, hc and herdr-nvim binary, so upstream's real installer
// goes all the way through without a build or a Herdr app.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox } = require("../support/sandbox.cjs");
const { patchedUpstream } = require("../support/patched-nvim.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const SERVICE = path.join(ROOT, "services", "herdr-nvim");
const FS_LUA = path.join("lua", "herdr-nvim", "fs.lua");
const patched = patchedUpstream();

// herdr-nvim as the installer calls it; FAIL_SETUP is the status `app-setup install` ends with.
const BINARY = `#!/bin/sh
echo "herdr-nvim $*" >> "$SANDBOX_LOG"
[ "$1 $2" != "app-setup install" ] || exit "\${FAIL_SETUP:-0}"
`;

let sb, service, tmp, herdr, runtime;
beforeEach(() => {
  sb = makeSandbox("nvim-local-install");
  service = path.join(sb.root, "service");
  const target = path.join(SERVICE, "upstream", "target");
  fs.cpSync(SERVICE, service, { recursive: true, filter: (from) => from !== target });
  tmp = path.join(sb.root, "tmp");
  herdr = path.join(sb.home, "herdr");
  runtime = path.join(sb.home, ".local", "share", "herdr-nvim", "app");
  fs.mkdirSync(tmp);
  fs.mkdirSync(herdr);
  sb.fake("herdr-app", "exit 0");
  sb.fake("hc", "exit 0");
  fs.writeFileSync(path.join(sb.root, "binary"), BINARY, { mode: 0o755 });
  sb.fake("cargo", `echo "cargo $* in $PWD" >> "$SANDBOX_LOG"
[ -z "\${FAIL_CARGO:-}" ] || exit 101
while [ $# -gt 0 ]; do [ "$1" != --target-dir ] || dir=$2; shift; done
mkdir -p "$dir/release" && cp "${path.join(sb.root, "binary")}" "$dir/release/herdr-nvim"`);
});
afterEach(() => sb.cleanup());

const run = (args = [], env = {}) => sb.run(path.join(service, "install.sh"), args, { TMPDIR: tmp, ...env });
const install = (args = [], env = {}) => run(["--home", herdr, ...args], env);
const cargo = () => sb.calls().filter((line) => line.startsWith("cargo "));
const installed = () => (fs.existsSync(runtime) ? fs.readdirSync(runtime).filter((d) => !d.startsWith(".")) : []);

// Every file under upstream/ with its content, the build output aside.
function snapshot() {
  const out = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.name === "target") continue;
      if (entry.isDirectory()) walk(file);
      else out[path.relative(service, file)] = fs.readFileSync(file, "base64");
    }
  };
  walk(path.join(service, "upstream"));
  return out;
}

test("installs the patched Lua and mods, built in upstream/, which stays as it was", () => {
  const before = snapshot();
  const r = install();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(installed().length, 1);
  const root = path.join(runtime, installed()[0]);
  assert.strictEqual(fs.readFileSync(path.join(root, FS_LUA), "utf8"), fs.readFileSync(path.join(patched, FS_LUA), "utf8"));
  assert.deepStrictEqual(fs.readdirSync(path.join(root, "lua", "herdr-nvim")).sort(),
    fs.readdirSync(path.join(patched, "lua", "herdr-nvim")).sort());
  assert.strictEqual(fs.readFileSync(path.join(herdr, "mods", "herdr-nvim", "lib.js"), "utf8"),
    fs.readFileSync(path.join(ROOT, "mods", "herdr-nvim", "lib.js"), "utf8"));
  const upstream = path.join(fs.realpathSync(service), "upstream");
  assert.deepStrictEqual(cargo(), [`cargo build --release --quiet --target-dir ${upstream}/target in ${upstream}`]);
  assert.deepStrictEqual(snapshot(), before);
  assert.deepStrictEqual(fs.readdirSync(tmp), []);
});

test("passes its arguments on to the installer", () => {
  const r = install(["--panel-width", "420", "--tree", "nvim"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(sb.calls().some((c) => /^herdr-nvim app-setup install .*--panel-width 420$/.test(c)), sb.calls().join("\n"));
  assert.ok(sb.calls().includes("herdr-nvim app-config tree nvim"));
});

test("a --binary given relative to the caller's folder is installed, with no build", () => {
  const r = install(["--binary", "binary"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(cargo(), []);
  assert.strictEqual(fs.readFileSync(path.join(runtime, installed()[0], "bin", "herdr-nvim"), "utf8"), BINARY);
});

test("keeps the installer's exit status, and removes the copy", () => {
  const r = install([], { FAIL_SETUP: "7" });
  assert.strictEqual(r.status, 7, r.stderr);
  assert.deepStrictEqual(fs.readdirSync(tmp), []);
});

test("--uninstall, --help and a wrong argument reach the installer without a build", () => {
  assert.strictEqual(install(["--binary", "binary"]).status, 0);
  const help = run(["--help"]);
  assert.strictEqual(help.status, 0, help.stderr);
  assert.match(help.stdout, /--uninstall/);
  const wrong = run(["--nonsense"]);
  assert.strictEqual(wrong.status, 1);
  assert.match(wrong.stderr, /unknown argument --nonsense/);
  const gone = install(["--uninstall"]);
  assert.strictEqual(gone.status, 0, gone.stderr);
  assert.ok(!fs.existsSync(path.join(herdr, "mods", "herdr-nvim")));
  assert.deepStrictEqual(cargo(), []);
  assert.deepStrictEqual(fs.readdirSync(tmp), []);
});

test("a failed build installs nothing", () => {
  const r = install([], { FAIL_CARGO: "1" });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /cargo build failed; nothing installed/);
  assert.deepStrictEqual(installed(), []);
  assert.deepStrictEqual(fs.readdirSync(tmp), []);
});

test("an upstream that already has the change stops the install, and keeps the change", () => {
  const theirs = path.join(service, "upstream", FS_LUA);
  fs.copyFileSync(path.join(patched, FS_LUA), theirs);
  const before = snapshot();
  const r = install();
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /does not apply to upstream\/; nothing installed/);
  assert.deepStrictEqual(installed(), []);
  assert.deepStrictEqual(cargo(), []);
  assert.deepStrictEqual(snapshot(), before);
  assert.deepStrictEqual(fs.readdirSync(tmp), []);
});
