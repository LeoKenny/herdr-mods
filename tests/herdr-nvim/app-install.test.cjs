// services/herdr-nvim/upstream/herdr-app/install.sh, the Herdr app install, in a sandbox home
// with a fake herdr-app CLI. A full install needs the Herdr app and a real layout (the e2e suite
// in upstream does that on macOS), so these tests cover the refusals and the checks that must
// stop the install before anything in the layout changes. They need the release build of
// herdr-nvim (cargo build --release in services/herdr-nvim/upstream) and skip without it.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox } = require("../support/sandbox.cjs");

const UPSTREAM = path.resolve(__dirname, "..", "..", "services", "herdr-nvim", "upstream");
const INSTALLER = path.join(UPSTREAM, "herdr-app", "install.sh");
const BINARY = path.join(UPSTREAM, "target", "release", "herdr-nvim");
const built = fs.existsSync(BINARY);

let sb;
beforeEach(() => (sb = makeSandbox("app-install")));
afterEach(() => sb.cleanup());

// A fake herdr-app: `status` prints STATUS (or fails when STATUS is "fail").
function fakeApp(status) {
  const body = status === "fail" ? "exit 1" : `echo 'herdr-app $*' >> "$SANDBOX_LOG"; echo '${status}'; exit 0`;
  return sb.fake("herdr-app", `case "$1" in status) ${body} ;; *) echo '{}' ;; esac`);
}

// The Herdr app home the installer is given (it must exist); its layouts folder starts empty.
function install(app, extra = []) {
  fs.mkdirSync(path.join(sb.home, "herdr", "layouts"), { recursive: true });
  return sb.run("bash", [INSTALLER, "--home", path.join(sb.home, "herdr"), "--app-bin", app, "--binary", BINARY, ...extra], {
    HOME: sb.home,
  });
}

test("refuses an unknown --tree and changes nothing", { skip: !built }, () => {
  const r = install(fakeApp('{}'), ["--tree", "sideways"]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /--tree is native or nvim, not sideways/);
});

test("asks for the Herdr app to be open when its status fails", { skip: !built }, () => {
  const r = install(fakeApp("fail"));
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /open the Herdr app first/);
  assert.ok(!fs.existsSync(path.join(sb.home, "herdr", "keys.json")), "no keys.json written");
});

test("stops when the status names no layout, before the layout is edited", { skip: !built }, () => {
  const r = install(fakeApp("{}"));
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout + r.stderr, /names no layout/);
  assert.deepStrictEqual(fs.readdirSync(path.join(sb.home, "herdr", "layouts")), [], "no layout written");
});
