// services/herdr-nvim/upstream/herdr-app/install-nvim.sh in a sandbox. Neovim, Homebrew, GitHub and the
// herdr-nvim binary are fakes on PATH. The download path is tested offline: a fake curl serves a
// release record and a tarball whose SHA-256 is checked the same way the real one is.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { makeSandbox, have } = require("../support/sandbox.cjs");

const INSTALLER = path.resolve(__dirname, "..", "..", "services", "herdr-nvim", "upstream", "herdr-app", "install-nvim.sh");
const isLinuxX64 = process.platform === "linux" && process.arch === "x64";

let sb;
beforeEach(() => (sb = makeSandbox("install-nvim")));
afterEach(() => sb.cleanup());

// A herdr-nvim stand-in: app-nvim-check succeeds once $STATE/ready exists; app-config logs.
function fakeHerdrNvim() {
  const state = path.join(sb.root, "state");
  fs.mkdirSync(state);
  sb.fake(
    "herdr-nvim",
    `echo "herdr-nvim $*" >> "$SANDBOX_LOG"
case "$1" in
  app-nvim-check) if [ -f "${state}/ready" ]; then echo "nvim 0.11.0 at $STUB_NVIM"; exit 0; fi; echo "no nvim" >&2; exit 1 ;;
  app-config) [ "$2" = nvim-bin ] && touch "${state}/ready"; exit 0 ;;
esac`,
  );
  return { state, file: path.join(sb.bin, "herdr-nvim") };
}

const installNvim = (args, extra = {}) =>
  sb.run("bash", [INSTALLER, ...args], { HERDR_NVIM_INSTALL_METHOD: "", ...extra });

test("needs --herdr-nvim", () => {
  const r = installNvim([]);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /--herdr-nvim PATH is needed/);
});

test("says so and stops when Neovim is already there", () => {
  const hn = fakeHerdrNvim();
  fs.writeFileSync(path.join(hn.state, "ready"), "");
  const r = installNvim(["--herdr-nvim", hn.file], { STUB_NVIM: "/usr/bin/nvim" });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Neovim is already there: nvim 0\.11\.0/);
  assert.deepStrictEqual(sb.calls(), ["herdr-nvim app-nvim-check", "herdr-nvim app-nvim-check"]);
});

test("--method brew installs with Homebrew and then checks herdr-nvim sees it", () => {
  const hn = fakeHerdrNvim();
  sb.fake(
    "brew",
    `echo "brew $*" >> "$SANDBOX_LOG"
case "$1" in
  list) exit 1 ;;
  install) touch "${hn.state}/ready"; exit 0 ;;
  --prefix) echo "${sb.root}/brew"; exit 0 ;;
esac`,
  );
  const r = installNvim(["--herdr-nvim", hn.file, "--method", "brew"], { STUB_NVIM: "/brew/nvim" });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /installing Neovim with Homebrew/);
  assert.match(r.stdout, /ready: nvim 0\.11\.0/);
  assert.ok(sb.calls().includes("brew install neovim"));
});

test("an unknown --method is refused", () => {
  const hn = fakeHerdrNvim();
  const r = installNvim(["--herdr-nvim", hn.file, "--method", "snap"]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /--method is brew or download, not snap/);
});

test("download stops with a clear message when GitHub can't be reached", { skip: !isLinuxX64 }, () => {
  const hn = fakeHerdrNvim();
  sb.fake("curl", "exit 6");
  const r = installNvim(["--herdr-nvim", hn.file, "--method", "download"]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /could not reach GitHub's API/);
});

// Builds a fake Neovim release: a tarball with bin/nvim, and the release record that names it.
function fakeRelease({ digestOverride } = {}) {
  const asset = "nvim-linux-x86_64";
  const src = path.join(sb.root, "release-src");
  fs.mkdirSync(path.join(src, asset, "bin"), { recursive: true });
  const nvim = path.join(src, asset, "bin", "nvim");
  fs.writeFileSync(nvim, '#!/bin/sh\necho "NVIM v0.11.0"\n', { mode: 0o755 });
  const tarball = path.join(sb.root, "nvim.tar.gz");
  execFileSync("tar", ["-czf", tarball, "-C", src, asset]);
  const digest = digestOverride ?? crypto.createHash("sha256").update(fs.readFileSync(tarball)).digest("hex");
  const record = path.join(sb.root, "release.json");
  fs.writeFileSync(
    record,
    // Pretty-printed, one key per line, as GitHub's API lays it out (the script reads it line by line).
    JSON.stringify({
      tag_name: "v0.11.0",
      assets: [
        {
          name: `${asset}.tar.gz`,
          digest: `sha256:${digest}`,
          browser_download_url: "https://example.invalid/nvim.tar.gz",
        },
      ],
    }, null, 2),
  );
  return { tarball, record };
}

function fakeCurl({ tarball, record }) {
  sb.fake(
    "curl",
    `out=""
while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; esac; shift; done
echo "curl -> $out" >> "$SANDBOX_LOG"
if [ "$(basename "$out")" = release.json ]; then cp "${record}" "$out"; else cp "${tarball}" "$out"; fi`,
  );
}

test("download installs the release when its SHA-256 matches, and points herdr-nvim at it", { skip: !isLinuxX64 || !have("tar") }, () => {
  const hn = fakeHerdrNvim();
  const release = fakeRelease();
  fakeCurl(release);
  const r = installNvim(["--herdr-nvim", hn.file, "--method", "download"], {
    XDG_DATA_HOME: path.join(sb.home, ".local", "share"),
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /downloading Neovim v0\.11\.0 \(nvim-linux-x86_64\)/);
  assert.match(r.stdout, /herdr-nvim: ready: nvim 0\.11\.0/);
  const bin = path.join(sb.home, ".local", "share", "herdr-nvim", "nvim", "nvim-linux-x86_64", "bin", "nvim");
  assert.ok(fs.existsSync(bin), `installed at ${bin}`);
  assert.ok(sb.calls().includes(`herdr-nvim app-config nvim-bin ${bin}`));
});

test("download is refused, and nothing is installed, when the SHA-256 does not match", { skip: !isLinuxX64 || !have("tar") }, () => {
  const hn = fakeHerdrNvim();
  fakeCurl(fakeRelease({ digestOverride: "0".repeat(64) }));
  const r = installNvim(["--herdr-nvim", hn.file, "--method", "download"]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /does not match its SHA-256; not installed/);
  assert.ok(!fs.existsSync(path.join(sb.home, ".local", "share", "herdr-nvim", "nvim", "nvim-linux-x86_64")));
  assert.ok(!sb.calls().some((c) => c.startsWith("herdr-nvim app-config")));
});
