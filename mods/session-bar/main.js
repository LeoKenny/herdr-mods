// session-bar: a bottom bar of chips for any Herdr layout. Left: the focused pane's folder,
// its branch, and git chips (↑ to push, ↓ to pull, changed, staged, conflicts, stashes).
// Right, while the focused pane runs Claude Code: model, effort, context window and the
// ctx / 5h / 7d meters (with the time left until 5h resets), which this mod's Claude Code
// plugin (services/session-bar/claude-plugin in herdr-mods) writes to
// ~/.local/state/herdr-session-bar/<terminal>.json. For a pane on another machine that file
// (and the router's, and Claude Code's settings) is read on that machine, and polled.
// While the Kanban board is focused, which has no session of its own, the right side shows the
// account's 5h and 7d limits, as the newest of those files on the machine of its space has them.
// Chips act: changed opens filetree's tree (it marks what changed), ↑ ↓ open a push / pull menu, the
// Claude chips open a card with every number. Colors come from theme().
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, home, layout, props, run, notify, openOverlay, closeOverlay, setShared } from "herdr";

const NAME = "session-bar";
const ICON = (name) => `mods/${NAME}/${name}.svg`;
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];
const METER = { ctx: "ansi6", "5h": "ansi5", "7d": "ansi2" };
const REMOTE_POLL_MS = 3000;
// How often the newest info file of a machine is looked up, for the account's limits.
const NEWEST_MS = 20000;
// How often the 5h countdown is checked; the bar is redrawn only when its text changes.
const TICK_MS = 5000;
const infoDir = (h = home()) => `${h}/.local/state/herdr-session-bar`;
// cc-model-router (a Claude Code plugin) writes its switch here, one file per terminal.
const routerDir = (h = home()) => `${h}/.local/state/herdr-model-router`;
// "duat/t10k" → { machine: "duat", id: "t10k" }; a local terminal has no machine. The plugin
// on that machine names its file by the bare id.
function terminalOn(terminal) {
  const i = terminal?.indexOf("/") ?? -1;
  return i > 0 ? { machine: terminal.slice(0, i), id: terminal.slice(i + 1) } : { machine: null, id: terminal ?? null };
}

function where() {
  const f = focused(), space = spaces().find((s) => s.active);
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd ?? f?.cwd ?? space?.folder ?? null, on, pane, terminal: pane?.terminal ?? f?.terminal ?? null, space };
}

const isBoard = (pane) => pane?.mod === "kanban";
// What the right side is about: the focused terminal, or for the Kanban board the machine of its
// space, since no mod pane has a terminal.
const infoKey = ({ pane, terminal, on }) => (isBoard(pane) ? `board:${on ?? ""}` : terminal);

const folderName = (cwd) => (!cwd ? null : cwd === home() ? "~" : cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "/");

// "claude-opus-4-8[1m]" → "Opus 4.8"; anything else as given.
function modelName(id) {
  const m = /(opus|sonnet|haiku|fable)[-_ ]?(\d+)?(?:[-.](\d+))?/i.exec(id ?? "");
  if (!m) return id ?? "";
  return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}${m[2] ? ` ${m[2]}${m[3] ? `.${m[3]}` : ""}` : ""}`;
}
// The 5h and 7d limits are the account's, not the session's, but a session's file only
// changes when that session takes a turn: an idle one keeps the numbers of its last turn.
// When another file on the same machine was written later, its limits stand in for this
// file's (any meter but ctx, which stays the session's own). `limitsAt` says from when.
function withFreshLimits(info, newest) {
  if (!info || !newest?.at || (info.at && newest.at <= info.at)) return info;
  const limits = (newest.meters ?? []).filter((m) => m.label !== "ctx");
  if (!limits.length) return info;
  return { ...info, meters: [...(info.meters ?? []).filter((m) => m.label === "ctx"), ...limits], limitsAt: newest.at };
}
// Milliseconds until a meter's window ends (negative once it has), or null when it has no
// reset time: ctx, a file from an older plugin, Pi.
function resetsIn(m, now = Date.now()) {
  const at = Date.parse(m?.resetsAt ?? "");
  return Number.isFinite(at) ? at - now : null;
}
// Gives a limit without a reset time the one another session's file (`from`) has for it, while
// that window is still open: a window's end is the account's and doesn't move. So a session
// still running a plugin older than 0.3.0 doesn't hide the countdown.
function withKnownResets(info, from, now = Date.now()) {
  if (!info?.meters || !from?.meters) return info;
  return { ...info, meters: info.meters.map((m) => {
    if (m.label === "ctx" || m.resetsAt) return m;
    const known = from.meters.find((k) => k.label === m.label);
    return resetsIn(known, now) > 0 ? { ...m, resetsAt: known.resetsAt } : m;
  }) };
}
// The limits of a machine for the board: those of its newest info file, or, when that one has
// none (only ctx), of the newest with a reset time. Null when neither has any.
function accountLimits({ newest, resets }, now = Date.now()) {
  for (const from of [newest, resets]) {
    const meters = (from?.meters ?? []).filter((m) => m.label !== "ctx");
    if (meters.length) return withKnownResets({ at: from.at, meters }, resets, now);
  }
  return null;
}
// A limit whose window has ended is back at 0, whatever the last reading said.
const withResets = (meters, now = Date.now()) => (meters ?? []).map((m) => {
  const left = resetsIn(m, now);
  return left !== null && left <= 0 ? { ...m, percent: 0 } : m;
});
// "1h 42m", "42m" under an hour, "reset" once the window has ended; null without a reset time.
// Minutes are rounded up, so the last one reads "1m".
function timeLeft(m, now = Date.now()) {
  const left = resetsIn(m, now);
  if (left === null) return null;
  if (left <= 0) return "reset";
  const mins = Math.ceil(left / 60000), h = Math.floor(mins / 60);
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
}
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// "resets 14:10" today, "resets Thu 09:00" on another day; null without a reset time.
function resetClock(m, now = Date.now()) {
  const left = resetsIn(m, now);
  if (left === null) return null;
  const d = new Date(m.resetsAt), p = (n) => String(n).padStart(2, "0");
  const day = d.toDateString() === new Date(now).toDateString() ? "" : `${WEEK[d.getDay()]} `;
  return `${left <= 0 ? "reset" : "resets"} ${day}${p(d.getHours())}:${p(d.getMinutes())}`;
}
const minsAgo = (at) => Math.max(0, Math.round((Date.now() - at) / 60000));
// Prints the most recently written info file in $1, a \x1e, and the most recently written one
// that has a reset time; either may be missing. File names are terminal ids, without spaces.
const NEWEST_SH = 'cd "$1" 2>/dev/null || exit 0; f=$(ls -t -- *.json 2>/dev/null | head -n 1); [ -n "$f" ] && cat -- "$f"; '
  + 'printf "\\036"; g=$(grep -l resetsAt -- *.json 2>/dev/null); [ -n "$g" ] && cat -- "$(ls -t -- $g | head -n 1)"; exit 0';
const windowLabel = (n) => (!n ? null : n >= 1_000_000 ? `${n / 1_000_000}M` : `${Math.round(n / 1000)}k`);
const isClaude = (pane) => Boolean(pane && (pane.app === "claude-code" || pane.program?.key === "claude"));
// pi writes the same file through ~/.pi/agent/extensions/herdr-session-bar.ts.
const isPi = (pane) => Boolean(pane && (pane.app === "pi" || pane.program?.key === "pi"));
const hasInfo = (pane) => isClaude(pane) || isPi(pane);

// Corners follow the shown layout's pane frame: square in a flush layout, rounded in a card one.
function frameRadius() {
  let pane = null;
  const walk = (n) => {
    if (!n || pane) return;
    if (n.content?.tab && n.content.pane) pane = n.content.pane;
    for (const c of n.children ?? []) walk(c);
  };
  try { walk(layout()); } catch {}
  const r = Number(pane?.radius ?? 6);
  return Math.max(0, Math.min(6, Number.isFinite(r) ? r : 6));
}

function parseStatus(stdout) {
  const g = { branch: null, upstream: "", ahead: 0, behind: 0, changed: 0, staged: 0, untracked: 0, conflicts: 0 };
  const recs = stdout.split("\0");
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    if (rec.startsWith("## ")) {
      const body = rec.slice(3);
      g.branch = body.startsWith("HEAD (no branch)") ? "detached" : body.match(/^(?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.|\s|$)/)?.[1] ?? body;
      g.upstream = body.match(/\.\.\.(\S+)/)?.[1] ?? "";
      g.ahead = Number(body.match(/ahead (\d+)/)?.[1] ?? 0);
      g.behind = Number(body.match(/behind (\d+)/)?.[1] ?? 0);
      continue;
    }
    if (rec.length < 4) continue;
    const xy = rec.slice(0, 2);
    if (/[RC]/.test(xy)) i++; // a rename or copy: the next record is its old path
    g.changed++;
    if (xy === "??") { g.untracked++; continue; }
    if (/U/.test(xy) || xy === "AA" || xy === "DD") { g.conflicts++; continue; }
    if (xy[0] !== " ") g.staged++;
  }
  return g;
}

// Finds the layout block that shows `mod` and makes it visible: selects it in every stack
// on the way and shows every node above it. False when the layout has no such block.
function revealMod(mod) {
  const path = [];
  const walk = (n) => {
    if (!n) return false;
    path.push(n);
    if (n.content?.mod === mod) return true;
    for (const c of n.children ?? []) if (walk(c)) return true;
    path.pop();
    return false;
  };
  let found = false;
  try { found = walk(layout()); } catch {}
  if (!found) return false;
  path.forEach((n, i) => {
    if (n.type === "stack" && path[i + 1]?.id) run("layout.select", { stack: n.id, child: path[i + 1].id });
    if (i > 0 && n.id) run("layout.show", { id: n.id });
  });
  return true;
}

export default class SessionBar extends View {
  init(_props, cx) {
    this.popup = props()?.popup ?? null;
    if (this.popup) return;
    this.git = null; this.info = null; this.width = 1000;
    this.homes = {}; this.routerPlugins = {}; this.newest = {};
    cx.timer.every(8000, (cx) => this.refresh(cx));
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.watchInfo(cx);
  }

  // Redraws the bar when the 5h countdown moved on since it was last drawn.
  countdown() { return timeLeft((this.info?.meters ?? []).find((m) => m.label === "5h")); }
  tick(cx) { if (this.countdown() !== this.drawnCountdown) cx.notify(); }

  // A machine's home folder: here home(), elsewhere asked once of that machine's shell. The
  // promise is kept, so reads that start together share one question; a failure is forgotten.
  homeOf(machine) {
    if (!machine) return Promise.resolve(home());
    this.homes[machine] ??= exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine }).then((r) => {
      const h = r?.code === 0 ? r.stdout.trim() : "";
      if (!h) throw new Error(`no home on ${machine}`);
      return h;
    }).catch((e) => { delete this.homes[machine]; throw e; });
    return this.homes[machine];
  }

  // ── git ──────────────────────────────────────────────────────────────────────────────
  refresh(cx) {
    const { cwd, on } = where();
    if (!cwd) { this.git = null; this.watchRepo(null, null, cx); return; }
    if (this.loading) { this.again = true; return; }
    const key = JSON.stringify([cwd, on]);
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const g = (args) => exec("git", [...READ, ...args], { cwd, on });
        const top = await g(["rev-parse", "--show-toplevel"]).catch(() => null);
        if (top?.code !== 0) { if (this.key === key) { this.git = null; this.watchRepo(null, null, cx); } return; }
        const [status, stash] = await Promise.all([
          g(["status", "--porcelain=v1", "-z", "-b", "--untracked-files=normal"]),
          g(["rev-list", "--walk-reflogs", "--count", "refs/stash"]).catch(() => null),
        ]);
        if (this.key !== key || status.code !== 0) return;
        this.git = { ...parseStatus(status.stdout), stash: stash?.code === 0 ? Number(stash.stdout.trim()) || 0 : 0, top: top.stdout.trim(), cwd, on };
        this.watchRepo(this.git.top, on, cx);
      } catch { if (this.key === key) this.git = null; }
      finally {
        this.loading = false;
        if (this.again) { this.again = false; this.refresh(cx); }
        if (JSON.stringify(this.git) !== this.drawnGit) cx.notify();
      }
    });
  }

  // Watches the shown repo's folder, and only it: the watch before is given back (Herdr has 64
  // for all mods). None for a repo on another machine or a folder that isn't one.
  watchRepo(top, on, cx) {
    const want = on ? null : top;
    if ((this.watched ?? null) === want) return;
    this.watched = want;
    this.repoWatch?.cancel?.();
    this.repoWatch = null;
    const run = (this.watchRun = (this.watchRun ?? 0) + 1);
    if (!want) return;
    cx.spawn(async (cx) => {
      try {
        while (this.watchRun === run) {
          await (this.repoWatch = watchFolder(want));
          if (this.watchRun === run) this.refresh(cx);
        }
      } catch { if (this.watchRun === run) this.watched = null; }
    });
  }

  // ── Claude, from the session-bar plugin ──────────────────────────────────────────────
  watchInfo(cx) {
    const follow = (dir) => cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(dir); this.readInfo(cx); } catch { await cx.sleep(5000); }
      }
    });
    cx.spawn(async (cx) => {
      try { await exec("mkdir", ["-p", infoDir(), routerDir()]); } catch {}
      this.readInfo(cx);
      follow(infoDir());
      follow(routerDir());
    });
    // A remote machine's files can't be watched from here: poll them while its pane is focused,
    // unless the last read still waits for a slow machine. The board is polled here too: a file
    // written within NEWEST_MS of the last look is only seen by a later read.
    cx.timer.every(REMOTE_POLL_MS, (cx) => {
      const { pane, terminal } = where();
      if (!this.reading && (isBoard(pane) || terminalOn(terminal).machine)) this.readInfo(cx);
    });
    // Whether the plugin is enabled at all lives in Claude Code's settings, on the pane's machine.
    cx.timer.every(30000, (cx) => this.readPlugin(cx));
    this.readPlugin(cx);
  }

  // A machine's newest info file and its newest one with a reset time ({ newest, resets },
  // null for none), looked up at most every NEWEST_MS.
  async newestOf(machine, h) {
    const k = machine ?? "", c = this.newest[k];
    if (c && Date.now() - c.t < NEWEST_MS) return c.value;
    const r = await exec("sh", ["-c", NEWEST_SH, "sh", infoDir(h)], { on: machine }).catch(() => null);
    // A machine that didn't answer keeps what it said last; the board has nothing else to show.
    if (r?.code !== 0 && c) { c.t = Date.now(); return c.value; }
    const [newest, resets] = (r?.code === 0 ? r.stdout : "").split("\x1e").map((text) => { try { return JSON.parse(text); } catch { return null; } });
    const value = { newest: newest ?? null, resets: resets ?? null };
    this.newest[k] = { t: Date.now(), value };
    return value;
  }

  get routerPlugin() { return this.routerPlugins?.[terminalOn(where().terminal).machine ?? ""]; }

  readPlugin(cx) {
    const { machine } = terminalOn(where().terminal);
    cx.spawn(async (cx) => {
      let enabled = null;
      try {
        const text = await readTextFile(`${await this.homeOf(machine)}/.claude/settings.json`, { on: machine });
        const plugins = JSON.parse(text ?? "{}").enabledPlugins ?? {};
        const key = Object.keys(plugins).find((k) => k.startsWith("cc-model-router@"));
        enabled = key ? plugins[key] === true : null;
      } catch {}
      const k = machine ?? "";
      if (enabled !== this.routerPlugins[k]) { this.routerPlugins[k] = enabled; cx.notify(); }
    });
  }

  readInfo(cx) {
    const { terminal, pane, on } = where();
    if (isBoard(pane)) return this.readLimits(on, cx);
    if (!terminal || !hasInfo(pane)) { if (this.info || this.router) { this.info = null; this.router = null; cx.notify(); } return; }
    const { machine, id } = terminalOn(terminal);
    if (machine && !(machine in this.routerPlugins)) this.readPlugin(cx);
    this.reading = (this.reading ?? 0) + 1;
    cx.spawn(async (cx) => {
      let info = null, router = null;
      try {
        const h = await this.homeOf(machine);
        try { info = JSON.parse((await readTextFile(`${infoDir(h)}/${id}.json`, { on: machine })) ?? "null"); } catch {}
        try { router = JSON.parse((await readTextFile(`${routerDir(h)}/${id}.json`, { on: machine })) ?? "null"); } catch {}
        if (info) {
          const { newest, resets } = await this.newestOf(machine, h);
          info = withKnownResets(withFreshLimits(info, newest), resets);
        }
      } catch {} finally { this.reading--; }
      if (where().terminal !== terminal) return;
      const routerNow = router?.ended ? null : router;
      if (JSON.stringify([info, routerNow]) === JSON.stringify([this.info, this.router])) return;
      this.info = info; this.router = routerNow;
      cx.notify();
    });
  }

  // The board's right side: the limits of the account, from the machine of its space.
  readLimits(machine, cx) {
    const key = infoKey(where());
    this.reading = (this.reading ?? 0) + 1;
    cx.spawn(async (cx) => {
      let info = null;
      try { info = accountLimits(await this.newestOf(machine, await this.homeOf(machine))); }
      catch {} finally { this.reading--; }
      if (infoKey(where()) !== key) return;
      if (JSON.stringify([info, null]) === JSON.stringify([this.info, this.router])) return;
      this.info = info; this.router = null;
      cx.notify();
    });
  }

  // The popup has to be told its height: padding, the caption, the model line, the router
  // note at about 40 characters a line, a row per meter (and a line under it for its reset
  // time) and the "updated" line, plus a little room. The card also scrolls, should a theme's font run larger.
  claudeCardHeight(i, router) {
    const GAP = 9, LINE = 15;
    const routerLines = router ? Math.ceil(router.label.length / 40) : 0;
    return 24 + 14 + (i?.model ? GAP + 18 : 0) + (routerLines ? GAP + routerLines * LINE : 0)
      + (i?.meters?.length ?? 0) * (GAP + 18) + (i?.meters ?? []).filter((m) => resetClock(m)).length * (2 + LINE)
      + (i?.at ? GAP + LINE : 0) + 12;
  }

  // cc-model-router for the focused Claude Code pane: the plugin's switch in Claude Code's
  // settings, then that session's own /router on|off. Null when the plugin isn't installed.
  routerState() {
    if (this.routerPlugin === null || this.routerPlugin === undefined) return null;
    if (!this.routerPlugin) return { on: false, word: "disabled", label: "cc-model-router plugin is disabled in Claude Code" };
    const r = this.router;
    if (!r) return { on: true, word: "on", label: "cc-model-router is enabled. This session reports its state after it restarts" };
    if (!r.on) return { on: false, word: "off", label: "Router off in this session · /router on turns it on" };
    return { on: true, word: "on", label: r.model ? `Router on · picked ${modelName(r.model)}${r.tier ? ` for a ${r.tier} prompt` : ""}` : "Router on · picks the model for each prompt" };
  }

  // ── actions ──────────────────────────────────────────────────────────────────────────
  openChanged() {
    setShared("filetree.view", { view: "tree", n: Date.now() });
    if (!revealMod("filetree")) run("pane.split", { direction: "right", mod: "filetree" });
  }

  openPopup(kind, height) {
    openOverlay({ mod: NAME, kind: "popup", width: 280, height, props: { popup: { kind, git: this.git, info: this.info, router: isClaude(where().pane) ? this.routerState() : null } } });
  }

  // ── drawing ──────────────────────────────────────────────────────────────────────────
  chip(id, t, R, { icon, iconColor, color, tip, onClick }, ...kids) {
    return h_flex().id(id).h(20).px(7).gap(5).flex_none().items_center().rounded(R)
      .text_size(11.5).text_color(color ?? t.muted)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .when(Boolean(onClick), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { onClick(cx); cx.notify(); }))
      .when(Boolean(icon), (el) => el.child(svg(ICON(icon)).size(11).flex_none().text_color(iconColor ?? color ?? t.dim)))
      .children(kids.filter((k) => k !== null && k !== undefined && k !== ""));
  }

  meterColor(t, label, pct) {
    return pct >= 95 ? t.ansi1 : pct >= 80 ? t.ansi3 : t[METER[label] ?? "accent"] ?? t.accent;
  }

  track(t, pct, color, w = 46, h = 4) {
    return div().w(w).h(h).flex_none().bg(t.raised).child(div().h_full().w(Math.max(pct > 0 ? 2 : 0, (w * pct) / 100)).bg(color));
  }

  renderPopup() {
    const t = theme(), p = this.popup, close = () => closeOverlay(props().overlay);
    const item = (id, label, sub, act) => v_flex().id(id).px(10).py(6).gap(1).rounded(frameRadius()).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click(() => { close(); act(); }).child(div().text_size(12.5).text_color(t.foreground).child(label)).when(Boolean(sub), (el) => el.child(div().text_size(11).text_color(t.dim).child(sub)));
    const gitRun = (args, doing, done) => {
      const g = p.git;
      notify({ title: `${doing}…`, level: "info", timeout: 1500 });
      // A big push, or a hook that runs tests, takes longer than exec's own 30 seconds.
      exec("git", args, { cwd: g.cwd, on: g.on, timeout: 600000 })
        .then((r) => notify(r.code === 0 ? { title: done, body: (r.stderr || r.stdout).trim().split("\n").pop(), level: "success", timeout: 3000 } : { title: `${doing} failed`, body: (r.stderr || r.stdout).trim(), level: "error", timeout: 6000 }))
        .catch((e) => notify({ title: `${doing} failed`, body: String(e?.message ?? e), level: "error", timeout: 6000 }));
    };
    if (p.kind === "git") {
      const g = p.git, up = g.upstream || "its upstream";
      return v_flex().id("sb-git").size_full().p(5).bg(t.popover ?? t.surface).children([
        g.ahead ? item("sb-push", `Push ${g.ahead} commit${g.ahead === 1 ? "" : "s"}`, `to ${up}`, () => gitRun(["push"], "Pushing", "Pushed")) : null,
        g.behind ? item("sb-pull", `Pull ${g.behind} commit${g.behind === 1 ? "" : "s"}`, `from ${up}`, () => gitRun(["pull", "--ff-only"], "Pulling", "Pulled")) : null,
        item("sb-fetch", "Fetch", "update ↑ ↓ from the remote", () => gitRun(["fetch"], "Fetching", "Fetched")),
      ].filter(Boolean));
    }
    const i = p.info ?? {};
    return v_flex().id("sb-claude").size_full().overflow_y_scrollbar().px(14).py(12).gap(9).bg(t.popover ?? t.surface).text_size(12).text_color(t.muted)
      .child(div().text_size(10.5).font_semibold().text_color(t.dim).child(i.harness === "pi" ? "PI" : i.model ? "CLAUDE CODE" : "CLAUDE LIMITS"))
      .when(Boolean(i.model), (el) => el.child(h_flex().gap(8).items_center()
        .child(svg(ICON("sparkles")).size(13).text_color(t.ansi3))
        .child(div().text_color(t.foreground).font_medium().child(modelName(i.model)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child([i.effort, windowLabel(i.window) && `${windowLabel(i.window)} context`].filter(Boolean).join(" · ")))))
      .when(Boolean(p.router), (el) => el.child(div().text_size(11).text_color(t.dim).child(p.router.label)))
      .children(withResets(i.meters).map((m) => v_flex().gap(2)
        .child(h_flex().gap(8).items_center()
          .child(div().w(26).flex_none().text_color(t.dim).child(m.label))
          .child(div().flex_1().child(this.track(t, m.percent, this.meterColor(t, m.label, m.percent), 170, 5)))
          .child(div().w(34).flex_none().text_right().child(`${m.percent}%`)))
        .when(Boolean(resetClock(m)), (el) => el.child(div().pl(34).text_size(11).text_color(t.dim).child(resetClock(m))))))
      .when(Boolean(i.at), (el) => el.child(div().text_size(11).text_color(t.dim).child(`updated ${minsAgo(i.at)} min ago${i.limitsAt ? ` · limits ${minsAgo(i.limitsAt)} min ago` : ""}`)));
  }

  render(cx) {
    if (this.popup) return this.renderPopup();
    const t = theme(), w = where();
    const key = JSON.stringify([w.cwd, w.on]);
    if (key !== this.key) { this.key = key; this.git = null; this.refresh(cx); }
    const about = infoKey(w), board = isBoard(w.pane);
    if (about !== this.infoFor) { this.infoFor = about; this.info = null; this.router = null; this.readInfo(cx); }
    this.drawnGit = JSON.stringify(this.git);
    const R = frameRadius(), g = this.git, i = this.info, wide = this.width >= 900, mid = this.width >= 620;
    const ink = t.accent, name = folderName(w.cwd);
    const branch = g?.branch ?? w.pane?.branch ?? w.space?.branch ?? null;
    const chip = (id, opts, ...kids) => this.chip(id, t, R, opts, ...kids);
    const left = [
      name ? h_flex().id("sb-folder").gap(6).flex_none().items_center().tooltip(w.cwd ?? "").child(svg(ICON("folder")).size(13).text_color(ink)).child(div().max_w(180).truncate().child(name)) : null,
      branch ? chip("sb-branch", { icon: "git-branch", iconColor: ink, color: t.foreground, tip: g?.upstream ? `Tracks ${g.upstream} · click to copy` : "Click to copy", onClick: (cx) => { cx.write_to_clipboard(branch); notify({ title: "Copied", body: branch, timeout: 1500 }); } }, div().max_w(wide ? 260 : 160).truncate().child(branch)) : null,
      g?.ahead ? chip("sb-ahead", { icon: "arrow-up", color: t.ansi6, tip: `${g.ahead} to push`, onClick: () => this.openPopup("git", g.behind ? 3 * 44 + 10 : 2 * 44 + 10) }, String(g.ahead)) : null,
      g?.behind ? chip("sb-behind", { icon: "arrow-down", color: t.ansi4, tip: `${g.behind} to pull`, onClick: () => this.openPopup("git", g.ahead ? 3 * 44 + 10 : 2 * 44 + 10) }, String(g.behind)) : null,
      g?.changed ? chip("sb-changed", { icon: "pencil", color: t.ansi11 ?? t.ansi3, tip: `${g.changed} uncommitted (${g.untracked} untracked) · open the file tree`, onClick: () => this.openChanged() }, String(g.changed)) : null,
      g?.staged && mid ? chip("sb-staged", { icon: "plus", color: t.ansi2, tip: `${g.staged} staged` }, String(g.staged)) : null,
      g?.conflicts ? chip("sb-conflicts", { icon: "triangle-alert", color: t.ansi1, tip: `${g.conflicts} with conflicts · open the file tree`, onClick: () => this.openChanged() }, String(g.conflicts)) : null,
      g?.stash && mid ? chip("sb-stash", { icon: "archive", color: t.dim, tip: `${g.stash} stash${g.stash === 1 ? "" : "es"}` }, String(g.stash)) : null,
    ].filter(Boolean);
    // The board has no ctx: it shows both limits from a middle width, and 5h alone below that.
    const meters = withResets(i?.meters).filter((m) => (board ? mid || m.label === "5h" : wide || m.label === "ctx"));
    const countdown = this.drawnCountdown = this.countdown();
    const router = isClaude(w.pane) ? this.routerState() : null;
    const claudeCard = () => this.openPopup("claude", this.claudeCardHeight(i, router));
    const routerChip = router ? chip("sb-router", { icon: "route", iconColor: router.on ? t.ansi2 : t.dim, color: router.on ? t.foreground : t.dim, tip: router.label, onClick: i ? claudeCard : null },
      div().child("Router"), div().text_color(router.on ? t.ansi2 : t.dim).child(router.word)) : null;
    const meterChips = meters.map((m) => chip(`sb-m-${m.label}`, { onClick: claudeCard, tip: `${m.label}: ${m.percent}% used` },
      div().text_color(t.dim).child(m.label), this.track(t, m.percent, this.meterColor(t, m.label, m.percent)), div().child(`${m.percent}%`),
      m.label === "5h" && countdown ? div().text_color(t.dim).child(`· ${countdown}`) : null));
    const right = board ? meterChips : i && hasInfo(w.pane) ? [
      routerChip,
      chip("sb-model", { icon: "sparkles", iconColor: t.ansi3, color: t.foreground, tip: i.model, onClick: claudeCard },
        div().child(modelName(i.model)),
        mid ? div().text_color(t.dim).child([i.effort, wide ? windowLabel(i.window) : null].filter(Boolean).join(" · ")) : null),
      ...meterChips,
    ].filter(Boolean) : [routerChip].filter(Boolean);
    return h_flex().id(NAME).size_full().px(14).gap(8).items_center().overflow_hidden().bg(t.chrome).border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 8) { this.width = size.width; cx.notify(); } })
      .children(left)
      .child(div().flex_1().min_w(8))
      .children(right);
  }
}
