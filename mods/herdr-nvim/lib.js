// herdr-nvim's mod helpers.

import { appHome, exec, focused, notify } from "herdr";
import { openCard } from "./card.js";
import { onRemote } from "./remote.js";

// The install script writes the wrapper here (it bakes in the binary, the
// herdr-app path and this window's home). Other mods use it the same way:
// `<appHome>/mods/herdr-nvim/bin/herdr-nvim open --tab <tab> <file>:<line>`.
export function bin() {
  return `${appHome()}/mods/herdr-nvim/bin/herdr-nvim`;
}

// Remote spaces (local patch): a space, tab, pane or terminal of another
// machine has a `machine/` prefix; on that machine its id is the bare part.
// herdr-nvim reads the core of the machine it runs on, so for a remote tab
// it runs there (`exec` with `on`), with bare ids, and the ids it answers
// with get the prefix back.
export function machineOf(id) {
  const i = typeof id === "string" ? id.indexOf("/") : -1;
  return i > 0 ? id.slice(0, i) : null;
}

export function bare(id) {
  const m = machineOf(id);
  return m ? id.slice(m.length + 1) : id;
}

function qualify(machine, id) {
  return machine && typeof id === "string" && id && !id.includes("/") ? `${machine}/${id}` : id;
}

// Runs the helper with `args` here, or on `machine` (its own install there,
// under that machine's home).
export function runBin(args, machine = null) {
  const [cmd, ...rest] = binArgv(args, machine);
  return machine ? exec(cmd, rest, { on: machine }) : exec(cmd, rest);
}

// The command line runBin runs, for a terminal of that machine too (card.js).
export function binArgv(args, machine = null) {
  if (!machine) return [bin(), ...args];
  return ["sh", "-c", 'exec "$HOME/.config/herdr-app/mods/herdr-nvim/bin/herdr-nvim" "$@"', "herdr-nvim", ...args];
}

// `at` (a `place()`) as `--ctx` takes it on the tab's own machine.
export function remoteCtx(at) {
  return JSON.stringify({ ...at, space: bare(at.space), tab: bare(at.tab), terminal: at.terminal ? bare(at.terminal) : null });
}

// The ids in a remote answer (`open`, `pick-file`), with their machine prefix.
function qualifyOut(machine, stdout) {
  if (!machine) return stdout;
  let out;
  try { out = JSON.parse(stdout); } catch { return stdout; }
  if (!out || typeof out !== "object") return stdout;
  for (const key of ["terminal", "closed", "closed_preview", "pane"]) out[key] = qualify(machine, out[key]);
  return JSON.stringify(out);
}

// The focused tab as `herdr-nvim --ctx` takes it (parsed), or null without
// one. Capture it before any await: the person may switch tabs meanwhile.
export function place(f = focused()) {
  if (!f?.space || !f?.tab) return null;
  // A folder only with a terminal: it is that terminal's (a focused mod pane,
  // such as the tree, has none; herdr-nvim then asks the tab's terminals).
  const terminal = f.terminal ?? null;
  return { space: f.space, tab: f.tab, terminal, cwd: terminal ? f.cwd ?? null : null };
}

export function context() {
  const p = place();
  return p && JSON.stringify(p);
}

// A command's `notice` (e.g. the tab's nvim runs an older herdr-nvim and was
// kept for its unsaved work) as a warning toast.
function noticeIn(stdout) {
  let notice = null;
  try {
    notice = JSON.parse(stdout)?.notice;
  } catch {}
  if (notice) notify({ title: "herdr-nvim", body: notice, level: "warning", timeout: 15000 });
}

// Runs `herdr-nvim <command> [args] --ctx <tab>` (the focused tab unless
// given); resolves with its stdout, or null after a toast saying what went
// wrong. No Neovim to start the tab's nvim with (exit 3): the card that
// offers to install it instead, unless `quiet`.
export async function nvim(command, args = [], tab = null, { quiet = false } = {}) {
  const at = tab ?? place();
  if (!at) {
    notify({ title: "herdr-nvim", body: "Open a tab first.", level: "warning" });
    return null;
  }
  const machine = machineOf(at.tab) ?? machineOf(at.space);
  const ctx = machine ? remoteCtx(at) : JSON.stringify(at);
  try {
    // Panes of a remote tab are made by this window (remote.js).
    const made = machine ? await onRemote(command, args, at, { quiet }) : undefined;
    if (made !== undefined) return made && JSON.stringify(made);
    const r = await runBin([command, ...args, "--ctx", ctx], machine);
    if (r.code === 0) {
      noticeIn(r.stdout);
      return qualifyOut(machine, r.stdout);
    }
    if (r.code === 3) {
      let missing = null;
      try { missing = JSON.parse(r.stdout).nvim_missing; } catch {}
      if (missing) {
        if (!quiet) openCard({ kind: "nvim", machine, ...missing });
        return null;
      }
    }
    notify({ title: `herdr-nvim ${command} failed`, body: (r.stderr || r.stdout).trim().slice(-400), level: "error" });
  } catch (e) {
    notify(machine
      ? { title: `herdr-nvim could not run on ${machine}`, body: String(e), level: "error" }
      : { title: "herdr-nvim is not installed here", body: `${bin()}: ${e}`, level: "error" });
  }
  return null;
}
