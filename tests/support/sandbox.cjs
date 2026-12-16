// Runs install scripts and other shell tools in a throwaway home, with fake commands on PATH.
// Nothing a test does reaches the real home, the real Herdr app or the real systemd user manager:
// HOME, XDG_* and HERDR_APP_HOME point inside the sandbox, and PATH holds only the fake bin
// folder plus the system's basic tools (the Windows entries in a WSL PATH break some tools).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SYSTEM_PATH = "/usr/local/bin:/usr/bin:/bin";

function makeSandbox(name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `herdr-mods-${name}-`));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  return {
    root,
    home,
    bin,
    log: path.join(root, "calls.log"),
    // A fake command on PATH. `script` is the body of a POSIX shell script; it can append to
    // the shared call log with "$SANDBOX_LOG".
    fake(command, script) {
      const file = path.join(bin, command);
      fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      return file;
    },
    env(extra = {}) {
      return {
        HOME: home,
        XDG_CONFIG_HOME: path.join(home, ".config"),
        XDG_DATA_HOME: path.join(home, ".local", "share"),
        XDG_STATE_HOME: path.join(home, ".local", "state"),
        PATH: `${bin}:${SYSTEM_PATH}`,
        SANDBOX_LOG: path.join(root, "calls.log"),
        LANG: "C",
        ...extra,
      };
    },
    // Runs a command with the sandbox environment; returns { status, stdout, stderr }.
    run(cmd, args = [], extra = {}, opts = {}) {
      const r = spawnSync(cmd, args, {
        env: this.env(extra),
        cwd: opts.cwd ?? root,
        encoding: "utf8",
        timeout: opts.timeout ?? 120000,
        input: opts.input ?? "",
      });
      return { status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr };
    },
    calls() {
      return fs.existsSync(this.log) ? fs.readFileSync(this.log, "utf8").trim().split("\n").filter(Boolean) : [];
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

// Whether a command exists on the machine running the tests (outside the sandbox).
function have(command) {
  return spawnSync("sh", ["-c", `command -v ${command}`], { encoding: "utf8" }).status === 0;
}

module.exports = { makeSandbox, have, SYSTEM_PATH };
