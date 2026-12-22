// The session-bar Claude Code plugin: its manifest and hooks are valid, and the
// module they point at exists.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const PLUGIN = path.resolve(__dirname, "..", "..", "services", "session-bar", "claude-plugin");
const json = (...p) => JSON.parse(fs.readFileSync(path.join(PLUGIN, ...p), "utf8"));

test("plugin.json names the plugin", () => {
  const p = json(".claude-plugin", "plugin.json");
  assert.equal(p.name, "session-bar");
  assert.match(p.version, /^\d+\.\d+\.\d+$/);
});

test("hooks.json points at a module that exists", () => {
  const h = json("hooks", "hooks.json");
  for (const m of h.modules) {
    assert.ok(fs.existsSync(path.join(PLUGIN, "hooks", m)), m);
  }
});

test("the types the mod reads exist", () => {
  assert.ok(fs.existsSync(path.join(PLUGIN, "types", "index.d.ts")));
  assert.equal(typeof json("tsconfig.json"), "object");
});

// ── which terminals a session writes for ─────────────────────────────────────────────────
// register.tsx's TERMINALS_SH, run with a made-up proc root: a background session (a
// `bg-spare` process that inherited another pane's HC_TERMINAL_ID) writes for the terminals
// of its `claude attach <id>` clients; a session run straight in a terminal, for that one.

const os = require("node:os");
const { execFileSync } = require("node:child_process");

const SRC = fs.readFileSync(path.join(PLUGIN, "hooks", "register.tsx"), "utf8");
const SH = /const TERMINALS_SH = String\.raw`([\s\S]*?)`/.exec(SRC)[1];

function fakeProc(procs, unix = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sb-proc-"));
  for (const [pid, p] of Object.entries(procs)) {
    const d = path.join(root, pid);
    fs.mkdirSync(path.join(d, "fd"), { recursive: true });
    fs.writeFileSync(path.join(d, "cmdline"), p.argv.join("\0") + "\0");
    fs.writeFileSync(path.join(d, "status"), `Name:\tx\nPPid:\t${p.ppid ?? 1}\n`);
    fs.writeFileSync(path.join(d, "environ"), Object.entries(p.env ?? {}).map(([k, v]) => `${k}=${v}`).join("\0") + "\0");
    for (const [fd, inode] of Object.entries(p.sockets ?? {})) fs.symlinkSync(`socket:[${inode}]`, path.join(d, "fd", fd));
  }
  fs.mkdirSync(path.join(root, "net"));
  fs.writeFileSync(path.join(root, "net", "unix"), ["Num       RefCount Protocol Flags    Type St Inode Path",
    ...unix.map(([inode, p]) => `0000000000000000: 00000002 00000000 00010000 0001 01 ${inode} ${p}`)].join("\n") + "\n");
  return root;
}

function probe(root, pid, env = {}) {
  const out = execFileSync("sh", ["-c", SH, "sh", root, String(pid)], { env: { PATH: process.env.PATH, HOME: "/home/u", ...env }, encoding: "utf8" });
  return out.trim().split("\n");
}

test("a background session writes for its attach clients' terminals, not the one it inherited", () => {
  const root = fakeProc({
    100: { argv: ["claude", "bg-spare", "--bg-spare", "/tmp/cc-daemon-1000/h/spare/a.claim.sock"], env: { HC_TERMINAL_ID: "t10k" }, sockets: { 5: 554, 17: 555 } },
    200: { argv: ["sh", "-c", "probe"], ppid: 100, env: { HC_TERMINAL_ID: "t10k" } },
    300: { argv: ["/home/u/.local/bin/claude", "attach", "3f9cecf0"], env: { HC_TERMINAL_ID: "t17z" } },
    301: { argv: ["claude", "attach", "deadbeef"], env: { HC_TERMINAL_ID: "t99" } },
    302: { argv: ["claude", "daemon", "run", "--spawned-by", "attach 3f9cecf0"], env: { HC_TERMINAL_ID: "t17z" } },
    303: { argv: ["claude", "attach", "3f9cecf0-6af6-4571-aa9e-afd36cd03914"], env: { HC_TERMINAL_ID: "t18" } },
  }, [[554, "/tmp/cc-daemon-1000/h/spare/a.claim.sock"], [555, "/tmp/cc-daemon-1000/h/rv/3f9cecf0.sock"], [556, "/tmp/cc-daemon-1000/h/rv/deadbeef.sock"]]);
  try {
    const lines = probe(root, 200, { HC_TERMINAL_ID: "t10k" });
    assert.deepEqual(lines.slice(0, 3), ["home /home/u", "mode background", "session 3f9cecf0"]);
    assert.deepEqual(lines.filter((l) => l.startsWith("terminal ")).sort(), ["terminal t17z", "terminal t18"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("a background session with no client attached writes for no terminal", () => {
  const root = fakeProc({
    100: { argv: ["claude", "bg-spare", "--bg-spare", "x"], env: { HC_TERMINAL_ID: "t10k" }, sockets: { 17: 555 } },
    200: { argv: ["sh"], ppid: 100 },
  }, [[555, "/tmp/cc-daemon-1000/h/rv/3f9cecf0.sock"]]);
  try {
    const lines = probe(root, 200, { HC_TERMINAL_ID: "t10k" });
    assert.ok(lines.includes("mode background"));
    assert.equal(lines.filter((l) => l.startsWith("terminal ")).length, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("a session run straight in a terminal writes for HC_TERMINAL_ID", () => {
  const root = fakeProc({
    400: { argv: ["claude", "--resume", "x"] },
    401: { argv: ["sh"], ppid: 400 },
  });
  try {
    assert.deepEqual(probe(root, 401, { HC_TERMINAL_ID: "t10k" }), ["home /home/u", "mode direct", "terminal t10k"]);
    assert.deepEqual(probe(root, 401), ["home /home/u", "mode direct"], "outside Herdr: no terminal");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("without a proc tree (not Linux) the session counts as run straight in its terminal", () => {
  assert.deepEqual(probe("/nonexistent-proc", 1234, { HC_TERMINAL_ID: "t5" }), ["home /home/u", "mode direct", "terminal t5"]);
});

test("parseTargets keeps valid terminal ids once and needs a home", () => {
  const body = /function parseTargets\(stdout: string\): Targets \| null \{([\s\S]*?)\n\}\n/.exec(SRC)[1]
    .replace("const terminals: string[] = []", "const terminals = []");
  const parseTargets = new Function("stdout", body);
  const plain = (x) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(plain(parseTargets("home /h\nmode background\nsession ab\nterminal t1\nterminal t1\nterminal ../x\nterminal t2\n")),
    { home: "/h", background: true, terminals: ["t1", "t2"] });
  assert.deepEqual(plain(parseTargets("home /h\nmode direct\n")), { home: "/h", background: false, terminals: [] });
  assert.equal(parseTargets("mode direct\nterminal t1\n"), null);
});
