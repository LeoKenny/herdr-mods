// A tab of another machine (local patch): its nvim and preview panes, made by
// this window.
//
// herdr-nvim makes a pane by asking the Herdr window of the machine it runs on
// (`herdr-app do pane.split`). For a remote tab that is the other machine's
// window, which is usually closed. This window shows the tab too and can
// change its panes, and the program of a pane it makes there runs there. So
// what `toggle`, `app-preview` and `open` do with panes is done here for a
// remote tab, whether or not that machine's window is open. herdr-nvim still
// does the rest on that machine: the check for Neovim, the folder, the tab's
// nvim.

import { exec, notify, panes, run } from "herdr";
import { openCard } from "./card.js";
import { bare, binArgv, machineOf, remoteCtx, runBin } from "./lib.js";
import { appConfig } from "./ops.js";
import { nvimPanes, parkedNvim, previewPane } from "./panel.js";

// `layout` prints the machine's layout document on one line.
const SH = `PATH="$HOME/.local/bin:$PATH"
layout() { printf '%s\\n' '{"jsonrpc":"2.0","id":1,"method":"doc.get","params":{"name":"herdr-app"}}' | hc connect; }
`;

// What opening needs to know, one JSON answer a line, in one trip ($1: --ctx).
const LOOK = `${SH}h="$HOME/.config/herdr-app/mods/herdr-nvim/bin/herdr-nvim"
"$h" app-nvim-check || exit $?
"$h" app-current --ctx "$1" || exit $?
"$h" daemons --json | tr -d '\\n' || exit $?
echo
layout`;

// Waits until nvim's pane of the tab $1 is where herdr-nvim looks for it: its
// terminal labelled and in the layout document. Prints the terminal.
const SHOWN = `${SH}i=0
while [ $i -lt 100 ]; do
  doc=$(layout)
  for t in $(hc ls --json --label "herdr-nvim.sidebar=$1" | tr '{,' '\\n\\n' | sed -n 's/^ *"address": *"\\([^"]*\\)".*/\\1/p'); do
    case $doc in *'"terminal":"'"$t"'"'*) echo "$t"; exit 0 ;; esac
  done
  i=$((i + 1))
  sleep 0.1
done
echo "nvim's pane did not start" >&2
exit 1`;

const sh = (script, args, machine) => exec("sh", ["-c", script, "herdr-nvim", ...args], { on: machine });

// How long a preview may take to show before the pane it replaces goes.
const SHOW_MS = 1000;

function failed(machine, body) {
  notify({ title: `herdr-nvim on ${machine}`, body: String(body).trim().slice(-400), level: "error" });
  return null;
}

// Pure: LOOK's answer: {folder, root, daemon}, or null when it isn't one.
// `root`: the root node of the tab's split tree, which a split takes as a pane.
export function parseLook(stdout, tab) {
  try {
    const [, now, daemons, doc] = stdout.trim().split("\n").map((line) => JSON.parse(line));
    const root = doc.result.value.spaces.flatMap((s) => s.tabs).find((t) => t.id === tab)?.root?.id;
    if (!root) return null;
    return { folder: now.tab_root, root, daemon: daemons.find((d) => d.tab_id?.endsWith(`:${tab}`)) ?? null };
  } catch {
    return null;
  }
}

async function look(at, machine, quiet) {
  const r = await sh(LOOK, [remoteCtx(at)], machine);
  if (r.code === 0) {
    return parseLook(r.stdout, bare(at.tab)) ?? failed(machine, "This tab is not in that machine's layout.");
  }
  let missing = null;
  if (r.code === 3) try { missing = JSON.parse(r.stdout).nvim_missing; } catch {}
  if (!missing) return failed(machine, r.stderr || r.stdout);
  if (!quiet) openCard({ kind: "nvim", machine, ...missing });
  return null;
}

// An nvim from before that machine's last install, as `toggle` treats it
// (stale.rs): stopped, so that the pane starts a new one, or kept for its
// work. Returns the notice about a kept one.
async function refresh(daemon, machine) {
  if (!daemon?.stale) return null;
  if (!daemon.unsaved_buffers && !daemon.pending_comments) {
    const r = await runBin(["daemons", "stop", daemon.tab_id], machine);
    if (r.code === 0) return null;
  }
  return "This tab's nvim still runs the herdr-nvim from before the last install and was kept for its unsaved work. " +
    "Save (:wa) and send or clear the comments, then close and reopen nvim (cmd-e twice) to update it.";
}

// nvim's pane beside the tab, or in the place of its preview. `start`: the
// tab's nvim runs before the pane shows, for a file opened in it right after.
async function openNvim(at, machine, { quiet = false, start = false } = {}) {
  const there = await look(at, machine, quiet);
  if (!there) return null;
  const notice = await refresh(there.daemon, machine);
  if (start) {
    const r = await runBin(["fs", '{"op":"defaults"}', "--ctx", remoteCtx(at)], machine);
    if (r.code !== 0) return failed(machine, r.stderr || r.stdout);
  }
  const { across, beside } = await appConfig();
  // One nvim screen per tab: a parked one that wasn't shown again goes.
  const parked = parkedNvim(at.tab), preview = previewPane(at.tab);
  if (parked) run("terminal.kill", { terminal: parked });
  run("pane.split", {
    direction: preview ? across : beside,
    pane: preview ?? `${machine}/${there.root}`,
    argv: binArgv(["sidebar", "--cwd", there.folder], machine),
  });
  const r = await sh(SHOWN, [bare(at.tab)], machine);
  if (r.code !== 0) return failed(machine, r.stderr || r.stdout);
  if (preview) run("pane.close", { pane: preview });
  if (notice) notify({ title: "herdr-nvim", body: notice, level: "warning", timeout: 15000 });
  return { terminal: `${machine}/${r.stdout.trim()}`, ...(preview ? { closed_preview: preview } : {}) };
}

// `file` rendered in the place of nvim or of a preview, else beside the tab.
async function openPreview(at, machine, file) {
  const { across, beside } = await appConfig();
  const terminal = nvimPanes(at.tab)[0] ?? null, old = previewPane(at.tab);
  const replaced = (terminal && panes().find((p) => p.terminal === terminal)?.pane) ?? old;
  let anchor = replaced;
  if (!anchor) {
    const there = await look(at, machine, false);
    if (!there) return null;
    anchor = `${machine}/${there.root}`;
  }
  run("pane.split", { direction: replaced ? across : beside, pane: anchor, mod: "herdr-nvim", props: { preview: file, tab: at.tab } });
  if (!replaced) return { preview: true };
  // The app applies a command a moment later; mods have no timer of their own.
  const shown = () => panes().some((p) => p.tab === at.tab && p.mod === "herdr-nvim" && p.pane !== old);
  for (const end = Date.now() + SHOW_MS; !shown() && Date.now() < end; ) await exec("sleep", ["0.05"], { on: machine });
  run("pane.close", { pane: replaced });
  return { preview: true, ...(terminal ? { closed: terminal } : { closed_preview: old }) };
}

function close(at) {
  const terminal = nvimPanes(at.tab)[0] ?? null, preview = previewPane(at.tab);
  const pane = terminal && panes().find((p) => p.terminal === terminal)?.pane;
  if (preview) run("pane.close", { pane: preview });
  if (pane) run("pane.close", { pane });
  return { ...(preview ? { closed_preview: preview } : {}), ...(terminal ? { closed: terminal } : {}) };
}

const flag = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

// The tab's nvim on screen (true), opened if it isn't; null when it can't be.
// A tab of this computer: true, herdr-nvim does it by itself.
export async function ensureNvim(at) {
  const machine = machineOf(at.tab);
  if (!machine || nvimPanes(at.tab).length) return true;
  return (await openNvim(at, machine, { start: true })) && true;
}

// What herdr-nvim's `command` prints, done here for the remote tab `at`: an
// object, or null after a toast. Undefined: herdr-nvim does it over there.
export async function onRemote(command, args, at, { quiet = false } = {}) {
  const machine = machineOf(at.tab);
  if (command === "app-preview") return openPreview(at, machine, flag(args, "--file"));
  if (command === "open") return nvimPanes(at.tab).length || (await openNvim(at, machine, { quiet, start: true })) ? undefined : null;
  if (command !== "toggle") return undefined;
  const state = flag(args, "--state"), file = flag(args, "--preview");
  const terminal = nvimPanes(at.tab)[0] ?? null, shown = Boolean(terminal || previewPane(at.tab));
  if (state === "close" || (!state && shown)) return close(at);
  if (terminal) return { terminal };
  return file && !shown ? openPreview(at, machine, file) : openNvim(at, machine, { quiet });
}
