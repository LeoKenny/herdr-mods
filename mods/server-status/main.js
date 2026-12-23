// Server Status: CPU, RAM, GPU use and GPU memory of this computer and of servers reached over
// ssh. Two views of one mod: the sidebar widget (props `{ role: "side" }`), a row of meters per
// server, and the dialog it opens, the last half hour of each as charts.
//
// The servers are the ssh names in data/server-status/hosts.json (`["local", "dgx01"]`), read
// on every sample, so an edit shows within one. Every POLL (POLL_AWAY while the window is in the background) one
// `sh` runs PROBE (stats.js) on each: on a server through ssh, which keeps its connection open
// between samples. Nothing is written there.
//
// The samples and their history live in this module. Each view has its own copy of it (see HISTORY)
// and takes a sample when the last is older than POLL and none is running, and redraws when there is
// a new one.

import { View, div, svg, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { exec, readTextFile, writeTextFile, appHome, checking, theme, settings, layout, run, props, closeOverlay, notify, shared, setShared, window as app } from "herdr";
import { PROBE, sshArgs, parse, record, runs, gpuTotals, pct, size, readHosts, hostName, inUse, hostEntry, addHost, removeHost, thin, wait } from "./stats.js";

const POLL = 5_000;
const POLL_AWAY = 30_000;
// A server that does not answer is asked again after 2×, 4×, … POLL: 10, 20, 40 s, and then once a
// minute for as long as it stays silent. One answer puts it back on the normal pace.
const BACKOFF_MAX = 60_000;
const TICK = 1_000;
const KEEP = 30 * 60_000;
const TIMEOUT = 12_000;
// A probe that has not reported this long after it started is given up on, whatever exec does: one
// that never returns must not keep its server from being probed again.
const STUCK = TIMEOUT + 8_000;
const HOSTS = () => `${appHome()}/data/server-status/hosts.json`;
// The "notify when a server goes online or offline" option, set from the Servers panel.
const NOTIFY = () => `${appHome()}/data/server-status/notify.json`;
// Each view of a mod runs in its own copy of this module, so the history is kept in a file too:
// the dialog opens with the half hour the widget has seen.
const HISTORY = () => `${appHome()}/data/server-status/history.json`;
const SAVE = 15_000;
const BLOCK = "server-status";
// A chart line keeps one point per STEP px of width: the mean of the samples there.
const STEP = 4;
// Chart lines are remade at most this often, about once per sample however many servers answer.
const REDRAW = 5_000;
const TIMING = () => `${appHome()}/data/server-status/timing.json`;
const MONO = () => settings()?.font_family ?? "JetBrains Mono";
const PALETTE = ["#5b8def", "#e3814f", "#8b7cf6", "#22a99a", "#b08d1e", "#d9649a", "#3fae6a", "#9aa4b2"];
const KINDS = [
  { id: "cpu", name: "CPU", color: (t) => t.ansi4 },
  { id: "mem", name: "RAM", color: (t) => t.ansi5 },
  { id: "gpu", name: "GPU", color: (t) => t.ansi2 },
  { id: "vram", name: "VRAM", color: (t) => t.ansi3 },
];

// ---------------------------------------------------------------- the samples

// How long each card took to draw and to make its chart lines (ms), for the dialog's header.
const cardTimings = new Map();

const store = {
  hosts: [],
  servers: new Map(), // host → { name, sample, history, error, at }
  version: 0,
  state: new Map(),   // host → { running, due, fails }: each server is probed on its own
  stepping: false,
  hostsAt: 0,         // when hosts.json was last read
  at: 0,              // when the last answer (or miss) came in
  loaded: false,
  saved: 0,
  notifyLoaded: false, // the options file has been read at least once
  notify: { events: {}, hidden: [], hideAfter: 2 }, // per server: "online", "offline" or "both" (none if absent); hidden: servers whose metrics are not shown; hideAfter: minutes of silence before a server's metrics are hidden
};

// The history the other views saved, for any server this copy has no samples of.
async function load() {
  if (store.loaded) return;
  store.loaded = true;
  try {
    const saved = JSON.parse(await readTextFile(HISTORY()) ?? "null");
    const cut = Date.now() - KEEP;
    for (const [h, sv] of Object.entries(saved?.servers ?? {})) {
      if (store.servers.has(h) || !Array.isArray(sv.history)) continue;
      store.servers.set(h, { name: sv.name ?? h, sample: sv.sample ?? null, history: sv.history.filter((x) => x.at > cut), error: null, at: sv.at ?? 0 });
    }
    if (!store.hosts.length && Array.isArray(saved?.hosts)) store.hosts = saved.hosts.filter((h) => store.servers.has(h));
    store.version++;
  } catch {}
}

const tenth = (v) => (v == null ? null : Math.round(v * 10) / 10);
async function save(at) {
  if (at - store.saved < SAVE) return;
  store.saved = at;
  const servers = {};
  for (const h of store.hosts) {
    const sv = store.servers.get(h);
    if (sv) servers[h] = { name: sv.name, at: sv.at, sample: sv.sample,
      history: sv.history.map((x) => ({ at: x.at, cpu: tenth(x.cpu), mem: tenth(x.mem), gpus: x.gpus.map((g) => ({ util: tenth(g.util), mem: tenth(g.mem) })) })) };
  }
  // Replaced only if it is still what was just read: a copy saving at the same moment wins.
  try { await writeTextFile(HISTORY(), JSON.stringify({ hosts: store.hosts, servers }), await readTextFile(HISTORY())); } catch {}
}

async function probe(host) {
  const r = host === "local"
    ? await exec("sh", ["-c", PROBE], { timeout: TIMEOUT })
    : await exec("ssh", sshArgs(host), { timeout: TIMEOUT });
  if (r.code !== 0) throw new Error((r.stderr || "").trim().split("\n").pop() || `exit code ${r.code}`);
  return parse(r.stdout);
}

const poll = () => (app()?.active === false ? POLL_AWAY : POLL);

// Something to do: hosts.json to read again, or a server whose turn has come and that is not still
// being probed.
function due(now) {
  if (now - store.hostsAt >= poll() - 200) return true;
  return store.hosts.some((h) => {
    const st = store.state.get(h);
    return !st || (st.running ? now - st.started > STUCK : now >= st.due - 200);
  });
}

// Reads the server list and starts a probe for each server that is due. It does not wait for the
// probes: each one reports when it is done, so a slow server holds up no other.
async function step() {
  if (store.stepping) return;
  store.stepping = true;
  try {
    await load();
    if (Date.now() - store.hostsAt >= poll() - 200) {
      let text = null;
      try { text = await readTextFile(HOSTS()); } catch {}
      store.hostsAt = Date.now();
      let notifyText = null;
      try { notifyText = await readTextFile(NOTIFY()); } catch {}
      store.notify = parseNotify(notifyText);
      store.notifyLoaded = true;
      const hosts = readHosts(text);
      for (const h of [...store.servers.keys()]) if (!hosts.includes(h)) store.servers.delete(h);
      for (const h of [...store.state.keys()]) if (!hosts.includes(h)) store.state.delete(h);
      for (const h of hosts) {
        if (!store.servers.has(h)) store.servers.set(h, { name: h === "local" ? "local" : hostName(h), sample: null, history: [], error: null, at: 0 });
      }
      store.hosts = hosts;
      store.version++;
    }
    const now = Date.now();
    for (const h of store.hosts) {
      let st = store.state.get(h);
      if (!st) store.state.set(h, st = { running: false, due: 0, fails: 0, started: 0, run: 0 });
      // Gave no answer, not even an error: counts as a miss, and a late answer is ignored.
      if (st.running && now - st.started > STUCK) { st.run++; finish(h, st, null, new Error("the probe never finished")); }
      if (!st.running && now >= st.due - 200) probeHost(h, st);
    }
  } finally {
    store.stepping = false;
  }
}

function probeHost(h, st) {
  const run = ++st.run;
  st.running = true;
  st.started = Date.now();
  probe(h).then((s) => ({ s }), (e) => ({ e })).then(({ s, e }) => { if (st.run === run) return finish(h, st, s, e); }).catch(() => {});
}

// A probe's answer (a sample, or the reason there is none): recorded, and the next one planned.
function finish(h, st, s, e) {
  st.running = false;
  if (!store.hosts.includes(h)) return;
  const at = Date.now();
  const was = store.servers.get(h) ?? { name: h === "local" ? null : hostName(h), sample: null, history: [], error: null, at: 0 };
  if (s) store.servers.set(h, { name: h === "local" ? s.host ?? "local" : hostName(h), sample: s, history: record(was.history, s, at, KEEP), error: null, at, down: null });
  // down: when the server stopped answering (the first miss in a row), kept until it answers again.
  else store.servers.set(h, { ...was, name: was.name ?? (h === "local" ? "local" : hostName(h)), error: String(e?.message ?? e), history: was.history.filter((x) => x.at > at - KEEP), down: was.down ?? at });
  st.fails = s ? 0 : st.fails + 1;
  reportChange(h, s, e, st.fails);
  st.due = at + wait(st.fails, poll(), BACKOFF_MAX);
  store.at = at;
  store.version++;
  return save(at);
}

// The saved options: each server's notify mode, and which servers' metrics are hidden. A missing or
// unreadable file means no notifications and every server's metrics shown. A plain list of servers
// (the first version of the notify option) means "both" for each of them.
const MODES = ["online", "offline", "both"];
const NEXT_MODE = { none: "online", online: "offline", offline: "both", both: null };
const MODE_LABEL = { online: "Notify: online", offline: "Notify: offline", both: "Notify: both" };
function parseNotify(text) {
  try {
    const v = JSON.parse(text ?? "null");
    const events = {};
    if (Array.isArray(v?.hosts)) for (const h of v.hosts) if (typeof h === "string") events[h] = "both";
    if (v?.events && typeof v.events === "object") for (const [h, m] of Object.entries(v.events)) if (MODES.includes(m)) events[h] = m;
    const hidden = Array.isArray(v?.hidden) ? v.hidden.filter((h) => typeof h === "string") : [];
    const hideAfter = Number.isInteger(v?.hideAfter) && v.hideAfter >= 1 ? v.hideAfter : 2;
    return { events, hidden, hideAfter };
  } catch {
    return { events: {}, hidden: [], hideAfter: 2 };
  }
}
// A server that has not answered for hideAfter minutes has its metrics hidden, until it answers again.
const silent = (h) => { const sv = store.servers.get(h); return Boolean(sv?.down) && Date.now() - sv.down > store.notify.hideAfter * 60_000; };
// The servers whose metrics are drawn in the sidebar widget and the dialog. Hidden ones are still sampled.
const shownHosts = () => store.hosts.filter((h) => !store.notify.hidden.includes(h) && !silent(h));
const noneShown = () => store.hosts.length > 0 && !shownHosts().length;

// Notifies when a server goes online or offline, if that server's option is on. Each copy of this mod
// (the sidebar widget and the dialog) probes on its own, so the last state is kept in shared state and a
// change is announced once. A server counts as offline after two misses in a row, so one slow answer
// does not notify. The first answer only sets the state: nothing is announced for it.
function reportChange(h, s, e, fails) {
  const key = `server-status:online:${h}`;
  const was = shared(key);
  const now = s ? true : fails >= 2 ? false : null;
  if (now === null || now === was) return;
  setShared(key, now);
  const mode = store.notify.events[h];
  if (was == null || !(mode === "both" || mode === (now ? "online" : "offline"))) return;
  const name = h === "local" ? "local" : hostName(h);
  if (now) notify({ title: `${name} is online`, body: `answered ${new Date().toLocaleTimeString()}`, level: "success", timeout: 15_000 });
  else notify({ title: `${name} is offline`, body: String(e?.message ?? e ?? "no answer"), level: "error", timeout: 15_000 });
}

// ---------------------------------------------------------------- small things

function fade(c, a) {
  if (typeof c !== "string" || !c.startsWith("#") || (c.length !== 7 && c.length !== 9)) return c;
  const base = c.length === 9 ? parseInt(c.slice(7), 16) / 255 : 1;
  const v = Math.round(Math.max(0, Math.min(1, base * a)) * 255).toString(16);
  return c.slice(0, 7) + v.padStart(2, "0");
}
const whole = (v) => (v == null ? "–" : `${Math.round(v)}%`);
const hot = (v, t, color) => (v != null && v >= 95 ? t.ansi1 : color);
const gpuWord = (gpus) => {
  if (!gpus.length) return null;
  const names = [...new Set(gpus.map((g) => g.name.replace(/^NVIDIA\s+/, "")))];
  return names.length === 1 ? `${gpus.length} × ${names[0]}` : names.join(", ");
};
function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const f = find(child, id); if (f) return f; }
  return null;
}
function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`;
}

// What each meter reads for a server: [value 0..100, the parts (one per GPU) or null, words].
function meters(sv) {
  const s = sv.sample;
  if (!s) return null;
  const g = gpuTotals(s.gpus);
  return {
    cpu: [s.cpu, null, `CPU ${whole(s.cpu)}${s.cores ? ` of ${s.cores} cores` : ""}`],
    mem: [pct(s.mem), null, s.mem ? `RAM ${size(s.mem.used)} of ${size(s.mem.total)} (${whole(pct(s.mem))})` : "RAM –"],
    gpu: s.gpus.length ? [g.share, s.gpus.map((x) => x.util),
      [`${g.busy} of ${s.gpus.length} GPUs in use (${whole(g.share)}), load ${whole(g.util)}`, ...s.gpus.map((x) => `GPU ${x.index} ${whole(x.util)}${inUse(x) ? "" : " (free)"}`)].join("\n")] : null,
    vram: s.gpus.length ? [pct(g.mem), s.gpus.map((x) => pct(x.mem)), s.gpus.map((x) => `GPU ${x.index} ${size(x.mem?.used)} of ${size(x.mem?.total)}`).join("\n")] : null,
  };
}

// ---------------------------------------------------------------- the view

const SIDE = { pad: 8, head: 14, row: 28, gap: 2, cell: 40 };

export default class ServerStatus extends View {
  init(_props, cx) {
    this.role = props()?.role ?? null;
    this.overlay = props()?.overlay ?? null;
    this.seen = -1;
    this.fitted = null;
    this.cards = new Map();   // host → { entity, sv }: the dialog's card per server, and the data it was last told of
    this.timingAt = 0;
    if (this.role !== "side") {
      this.handle = cx.focus_handle();
      this.handle.focus();
      // The servers panel: the list in hosts.json, and the fields to add one.
      this.editing = false;
      this.problem = null;
      this.hostInput = InputState.new({ placeholder: "ssh name, e.g. gpu-box or user@10.0.0.5" });
      this.viaInput = InputState.new({ placeholder: "via (gateway machine, optional)" });
      this.hideInput = InputState.new({ placeholder: "minutes" });
      this.hideInput.on("submit", (_e, cx) => this.setHideAfter(cx));
      this.hideInput.on("change", (_e, cx) => cx.notify()); // redraws the field's unsaved colour
      this.hideSynced = false;
      for (const input of [this.hostInput, this.viaInput]) {
        input.on("submit", (_e, cx) => this.add(cx));
        input.on("change", (_e, cx) => { if (this.problem) { this.problem = null; cx.notify(); } });
      }
    }
    if (checking()) return;
    const tick = (cx) => {
      if (store.version !== this.seen) cx.notify();
      if (this.role !== "side") this.syncCards(cx);
      // The minutes field shows the saved value once it has been read from the file.
      if (this.role !== "side" && !this.hideSynced && store.notifyLoaded) { this.hideSynced = true; this.hideInput.set_value(String(store.notify.hideAfter)); }
      // Slower while the window is in the background, so the history has no hole when you come back.
      if (store.stepping || !due(Date.now())) return;
      cx.spawn(async () => { await step(); });
    };
    cx.spawn(async () => { await step(); });
    cx.timer.every(TICK, tick);
  }

  zoom() { return Number(settings()?.zoom) || 1; }

  render(cx) {
    this.seen = store.version;
    return this.role === "side" ? this.side(cx) : this.dialog(cx);
  }

  open() { run("mod.open", { name: "server-status" }); }

  // ---------------------------------------------------------------- the sidebar widget

  // The block grows and shrinks with the servers it lists. Never while drawing.
  fit(cx, n) {
    const want = SIDE.pad * 2 + SIDE.head + n * (SIDE.row + SIDE.gap);
    if (this.fitted === want || checking()) return;
    this.fitted = want;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      if (find(layout(), BLOCK)?.size?.px !== want) try { run("layout.resize", { id: BLOCK, px: want }); } catch {}
    });
  }

  side(cx) {
    const t = theme();
    const list = shownHosts().map((h) => store.servers.get(h)).filter(Boolean);
    this.fit(cx, Math.max(1, list.length));
    const width = find(layout(), "sidebar")?.size?.px ?? Infinity;
    const el = v_flex().id("status-side").size_full().px(width < 160 ? 4 : 16).py(SIDE.pad).gap(SIDE.gap).cursor_pointer()
      .hover((st) => st.bg(t.hover)).on_click(() => this.open());
    if (width < 160) return this.rail(t, el, list);
    const head = h_flex().h(SIDE.head).items_center().text_size(10.5).text_color(t.dim)
      .child(div().flex_1().child("Servers"));
    for (const k of KINDS) head.child(div().w(SIDE.cell).ml(6).flex_none().text_right().child(k.name));
    el.child(head);
    if (!list.length) return el.child(div().text_size(11.5).text_color(t.dim).child(noneShown() ? "All offline or hidden" : "Reading…"));
    for (const sv of list) el.child(this.sideRow(t, sv));
    return el;
  }

  sideRow(t, sv) {
    const m = meters(sv);
    const row = h_flex().id(`status-row-${sv.name}`).h(SIDE.row).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(sv.error ? t.dim : t.muted).child(sv.name));
    if (!m || sv.error) {
      return row.tooltip(sv.error ?? "Reading…")
        .child(div().flex_none().text_size(11).text_color(sv.error ? t.ansi1 : t.dim).child(sv.error ? (m ? "not answering" : "offline") : "…"));
    }
    for (const k of KINDS) {
      const x = m[k.id];
      const cell = v_flex().id(`status-${sv.name}-${k.id}`).w(SIDE.cell).ml(6).flex_none().gap(2);
      if (!x) { row.child(cell.child(div().text_right().text_size(11).text_color(t.dim).child("–"))); continue; }
      const [v, parts, words] = x;
      const color = k.color(t);
      cell.tooltip(words)
        .child(div().text_right().font_family(MONO()).text_size(11).font_semibold().text_color(hot(v, t, t.foreground)).child(whole(v)))
        .child(this.track(t, parts ?? [v], color));
      row.child(cell);
    }
    return row;
  }

  // A meter: one bar, or one per GPU side by side.
  track(t, values, color) {
    const el = h_flex().w_full().h(3).gap(1);
    for (const v of values) {
      el.child(div().relative().flex_1().h_full().rounded(1.5).bg(t.hover)
        .child(div().absolute().left(0).top(0).h_full().w(`${Math.max(0, Math.min(100, v ?? 0))}%`).rounded(1.5).bg(hot(v, t, color))));
    }
    return el;
  }

  // The narrow sidebar: a dot per server, its busiest meter's color.
  rail(t, el, list) {
    el.items_center().justify_center();
    for (const sv of list) {
      const m = meters(sv);
      const most = m && !sv.error ? Math.max(...KINDS.map((k) => m[k.id]?.[0] ?? 0)) : null;
      el.child(div().id(`status-dot-${sv.name}`).size(8).rounded(4)
        .bg(most == null ? t.dim : most >= 95 ? t.ansi1 : most >= 75 ? t.ansi3 : t.ansi2)
        .tooltip(m && !sv.error ? `${sv.name}\n${KINDS.map((k) => m[k.id]?.[2]).filter(Boolean).join("\n")}` : `${sv.name}: ${sv.error ?? "reading…"}`));
    }
    return el;
  }

  // ---------------------------------------------------------------- the dialog

  key(e, cx) {
    if (e.key !== "escape") return;
    cx.stop_propagation();
    if (this.editing) { this.editing = false; this.handle.focus(); cx.notify(); return; }
    if (this.overlay) closeOverlay(this.overlay);
  }

  // ---------------------------------------------------------------- adding and removing servers

  // hosts.json changed: rewritten only if it is still what was read, then sampled at once.
  async edit(cx, change) {
    try {
      const was = await readTextFile(HOSTS());
      await writeTextFile(HOSTS(), `${change(was)}\n`, was);
      store.hostsAt = 0;
      await step();
    } catch (e) {
      this.problem = `Couldn't save: ${e?.message ?? e}`;
    }
    cx.notify();
  }

  add(cx) {
    const entry = hostEntry(this.hostInput.value(), this.viaInput.value());
    if (!entry) {
      this.problem = "A server is one ssh name (letters, digits, . _ - @), and so is the via gateway machine.";
      cx.notify();
      return;
    }
    if (store.hosts.includes(entry)) { this.problem = `${entry} is already in the list.`; cx.notify(); return; }
    this.hostInput.set_value("");
    this.viaInput.set_value("");
    this.problem = null;
    cx.spawn(async (cx) => this.edit(cx, (was) => addHost(was, entry)));
  }

  remove(cx, entry) {
    cx.spawn(async (cx) => this.edit(cx, (was) => removeHost(was, entry)));
  }

  // Saves a change to the options in data/server-status/notify.json. It reads the file first, so a
  // change made by another copy is kept; the write fails if the file changed in between.
  async changeNotify(cx, change) {
    try {
      const was = await readTextFile(NOTIFY());
      const next = change(parseNotify(was));
      await writeTextFile(NOTIFY(), `${JSON.stringify(next)}\n`, was);
      store.notify = next;
    } catch (e) {
      this.problem = `Couldn't save: ${e?.message ?? e}`;
    }
    cx.notify();
  }

  // Steps a server's notify mode: off, online, offline, both, off again.
  toggleNotify(cx, h) {
    cx.spawn(async (cx) => this.changeNotify(cx, (n) => {
      const events = { ...n.events };
      const next = NEXT_MODE[events[h] ?? "none"];
      if (next) events[h] = next; else delete events[h];
      return { ...n, events };
    }));
  }

  // The minutes field. Its colours change while the typed number is not the saved one.
  hideUnsaved() {
    return this.hideSynced && this.hideInput.value().trim() !== String(store.notify.hideAfter);
  }

  hideField(t) {
    const unsaved = this.hideUnsaved();
    return div().h(28).w(56).flex_none().px(8).flex().items_center().rounded(5).border(1)
      .border_color(unsaved ? t.accent : t.border).bg(unsaved ? t.selected : t.popover)
      .child(Input.new(this.hideInput).w_full().text_size(12.5));
  }

  // Saves the silence limit typed in the minutes field: a whole number of minutes, 1 or more.
  setHideAfter(cx) {
    const text = this.hideInput.value().trim();
    const minutes = Number(text);
    if (!/^\d+$/.test(text) || !Number.isInteger(minutes) || minutes < 1) {
      this.problem = "Enter a whole number of minutes, 1 or more.";
      cx.notify();
      return;
    }
    this.problem = null;
    cx.spawn(async (cx) => this.changeNotify(cx, (n) => ({ ...n, hideAfter: minutes })));
  }

  // Shows or hides a server's metrics in the sidebar and the dialog.
  toggleHidden(cx, h) {
    cx.spawn(async (cx) => this.changeNotify(cx, (n) => ({ ...n, hidden: n.hidden.includes(h) ? n.hidden.filter((x) => x !== h) : [...n.hidden, h] })));
  }

  button(t, id, label, onClick, { primary = false } = {}) {
    return div().id(id).flex_none().px(10).py(4).rounded(5).cursor_pointer().text_size(12)
      .when(primary, (d) => d.bg(t.accent).text_color(t.popover))
      .when(!primary, (d) => d.border(1).border_color(t.border).text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(label);
  }

  field(t, input) {
    return div().h(28).px(8).flex().items_center().rounded(5).border(1).border_color(t.border).bg(t.popover)
      .child(Input.new(input).w_full().text_size(12.5));
  }

  panel(t) {
    const el = v_flex().flex_none().mt(16).p(14).gap(10).rounded(8).border(1).border_color(t.border).bg(fade(t.hover, 0.4))
      .child(h_flex().items_center()
        .child(div().text_size(13).font_semibold().child("Servers"))
        .child(div().ml(10).text_size(11.5).text_color(t.dim).child("\"local\" is this computer. Each server needs key-based ssh login from here, or from its via gateway machine.")));
    el.child(h_flex().gap(8).items_center()
      .child(div().text_size(12).text_color(t.muted).child("Hide a server's metrics after it has been silent for"))
      .child(div().flex_1())
      .child(this.hideField(t))
      .child(div().text_size(12).text_color(t.muted).child("minutes"))
      .child(this.button(t, "status-hide-after", "Set", (cx) => this.setHideAfter(cx), { primary: this.hideUnsaved() })));
    const list = v_flex().gap(2);
    for (const h of store.hosts) {
      const sv = store.servers.get(h);
      const [name, via] = h.split(" via ");
      list.child(h_flex().id(`status-host-${h}`).h(28).px(8).gap(10).items_center().rounded(5).hover((st) => st.bg(t.hover))
        .child(div().size(7).rounded(3.5).flex_none().bg(!sv?.sample && !sv?.error ? t.dim : sv?.error ? t.ansi1 : t.ansi2))
        .child(div().font_family(MONO()).text_size(12.5).child(name === "local" ? `local (${sv?.name ?? "this computer"})` : name))
        .when(Boolean(via), (d) => d.child(div().text_size(11.5).text_color(t.dim).child(`via ${via}`)))
        .when(Boolean(sv?.error), (d) => d.child(div().min_w(0).truncate().text_size(11.5).text_color(t.ansi1).child(sv.error)))
        .child(div().flex_1())
        .child(this.button(t, `status-metrics-${h}`, store.notify.hidden.includes(h) ? "Metrics: hidden" : "Metrics: shown", (cx) => this.toggleHidden(cx, h)))
        .child(this.button(t, `status-notify-${h}`, MODE_LABEL[store.notify.events[h]] ?? "Notify: off", (cx) => this.toggleNotify(cx, h)))
        .child(this.button(t, `status-remove-${h}`, "Remove", (cx) => this.remove(cx, h))));
    }
    el.child(list);
    el.child(h_flex().gap(8).items_center()
      .child(this.field(t, this.hostInput).flex_1().min_w(0))
      .child(this.field(t, this.viaInput).w(260).flex_none())
      .child(this.button(t, "status-add", "Add", (cx) => this.add(cx), { primary: true })));
    if (this.problem) el.child(div().text_size(11.5).text_color(t.ansi1).child(this.problem));
    return el;
  }

  // The dialog's cards follow the servers: one made for a new server, one dropped for a removed one,
  // and one told to draw again when its server has an answer it has not seen.
  syncCards(cx) {
    let list = false;
    for (const [h, c] of [...this.cards]) {
      if (store.hosts.includes(h)) continue;
      this.cards.delete(h);
      list = true;
      // Released after the dialog has been drawn without it.
      cx.spawn(async (cx) => { await cx.sleep(200); c.entity.release(); });
    }
    for (const h of store.hosts) {
      const sv = store.servers.get(h);
      if (!sv) continue;
      const c = this.cards.get(h);
      if (!c) { this.cards.set(h, { entity: cx.new(ServerCard, { host: h }), sv }); list = true; }
      else if (c.sv !== sv) { c.sv = sv; cx.notify(c.entity); }
    }
    if (list) cx.notify();
    // The timings, kept in a file too so they can be read without opening the dialog.
    const now = Date.now();
    if (cardTimings.size && now - this.timingAt > 15_000) {
      this.timingAt = now;
      cx.spawn(async () => {
        try { await writeTextFile(TIMING(), JSON.stringify({ at: now, cards: Object.fromEntries(cardTimings) }), await readTextFile(TIMING())); } catch {}
      });
    }
  }

  dialog(cx) {
    const t = theme();
    const rows = [...cardTimings.values()];
    const most = (k) => Math.max(0, ...rows.map((r) => r[k]));
    const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
    const root = v_flex().id("status").size_full().min_h(0).bg(t.popover).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx));
    const head = h_flex().flex_none().h(44).px(24).gap(12).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(15).font_semibold().child("Server Status"))
      .child(div().text_size(11.5).text_color(t.dim).child(`every ${POLL / 1000} s · last ${KEEP / 60_000} min`))
      .child(div().text_size(10.5).text_color(t.dim).font_family(MONO())
        .tooltip("The slowest server's last draw, the last remaking of all chart lines (ms, how many, the slowest one)")
        .child(`draw ${most("draw")} ms · charts ${sum("charts")} ms (${sum("made")}, slowest ${most("worst")})`))
      .child(div().flex_1())
      .child(div().text_size(11.5).text_color(t.muted).child(store.at ? `updated ${ago(Date.now() - store.at)}` : "reading…"))
      .child(div().id("status-servers").px(8).py(3).rounded(5).cursor_pointer().text_size(12)
        .text_color(this.editing ? t.foreground : t.muted).when(this.editing, (d) => d.bg(t.hover))
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .tooltip("Add and remove servers")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.editing = !this.editing;
          this.problem = null;
          if (this.editing) this.hostInput.focus(); else this.handle.focus();
          cx.notify();
        })
        .child(this.editing ? "Done" : "Servers…"));
    if (this.overlay) {
      head.child(div().id("status-close").p(4).rounded(4).cursor_pointer().text_color(t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); closeOverlay(this.overlay); })
        .child(svg("mods/pane/close.svg").size(14)));
    }
    const body = v_flex().id("status-body").flex_1().min_h(0).overflow_y_scroll().px(24).pb(16);
    if (this.editing) body.child(this.panel(t));
    let shown = 0;
    for (const h of shownHosts()) {
      const c = this.cards.get(h);
      if (c) { body.child(c.entity); shown++; }
    }
    if (!shown) body.child(div().py(24).text_color(t.muted).child(noneShown() ? "Every server is offline or hidden." : "Reading the servers…"));
    return root.child(head).child(body);
  }
}

// One server's four charts, as a retained view of its own: a view is allowed only so much time to
// draw, and all the servers in one would run past it, while one server's charts draw in a few
// milliseconds. The dialog makes one per server and tells it when its server has new data; a card
// no one told is not drawn again.
class ServerCard extends View {
  init(props) {
    this.host = props?.host;
    this.sizes = {};
    this.paths = new Map();   // chart key → { sig, paths }
    this.wanted = new Map();  // chart key → { sig, make }: shapes to make, in build()
    this.building = false;
    this.timing = { draw: 0, charts: 0, worst: 0, made: 0 };  // ms: the last draw, the last pass over the charts
  }

  zoom() { return Number(settings()?.zoom) || 1; }

  render(cx) {
    const began = Date.now();
    const sv = store.servers.get(this.host);
    if (!sv) return div();
    const el = this.server(theme(), sv);
    this.build(cx);
    this.timing.draw = Date.now() - began;
    cardTimings.set(this.host, this.timing);
    return el;
  }

  server(t, sv) {
    const s = sv.sample;
    const el = v_flex().flex_none().pt(16).pb(4).gap(8);
    const facts = s ? [s.cores ? `${s.cores} cores` : null, s.mem ? `${size(s.mem.total)} RAM` : null, gpuWord(s.gpus)].filter(Boolean).join(" · ") : "";
    el.child(h_flex().gap(10).items_center()
      .child(div().size(7).rounded(3.5).bg(sv.error ? t.ansi1 : t.ansi2))
      .child(div().text_size(15).font_semibold().child(sv.name))
      .child(div().text_size(11.5).text_color(t.dim).child(facts))
      .child(div().flex_1())
      .when(Boolean(sv.error), (d) => d.child(div().min_w(0).truncate().text_size(11.5).text_color(t.ansi1).child(sv.error))));
    if (!s) return el;
    const g = gpuTotals(s.gpus);
    const charts = h_flex().gap(24).items_start();
    const gap = 2.5 * POLL_AWAY;
    charts.child(this.column(t, sv, "cpu", "CPU", whole(s.cpu),
      [{ color: t.ansi4, runs: runs(sv.history, (h) => h.cpu, gap), fill: true }], []));
    charts.child(this.column(t, sv, "mem", "RAM", s.mem ? `${size(s.mem.used)} / ${size(s.mem.total)}` : "–",
      [{ color: t.ansi5, runs: runs(sv.history, (h) => h.mem, gap), fill: true }], []));
    if (s.gpus.length) {
      const one = s.gpus.length === 1;
      const per = (pick) => s.gpus.map((_g, i) => ({ color: one ? null : PALETTE[i % PALETTE.length], runs: runs(sv.history, (h) => pick(h.gpus[i]), gap), fill: one }));
      const legend = (value) => (one ? [] : s.gpus.map((x, i) => [PALETTE[i % PALETTE.length], `${x.index}`, value(x)]));
      charts.child(this.column(t, sv, "gpu", one ? "GPU" : "GPU use", `${g.busy}/${s.gpus.length} in use (${whole(g.share)}) · load ${whole(g.util)}`,
        per((x) => x?.util).map((x) => ({ ...x, color: x.color ?? t.ansi2 })), legend((x) => whole(x.util))));
      charts.child(this.column(t, sv, "vram", "GPU memory", g.mem ? `${size(g.mem.used)} / ${size(g.mem.total)}` : "–",
        per((x) => x?.mem).map((x) => ({ ...x, color: x.color ?? t.ansi3 })), legend((x) => size(x.mem?.used))));
    } else {
      charts.child(v_flex().flex_1().min_w(0)).child(v_flex().flex_1().min_w(0));
    }
    return el.child(charts);
  }

  column(t, sv, kind, title, figure, series, legend) {
    const col = v_flex().flex_1().min_w(0).gap(4)
      .child(h_flex().h(18).items_center().gap(8)
        .child(div().text_size(12).text_color(t.muted).child(title))
        .child(div().flex_1())
        .child(div().font_family(MONO()).text_size(13).font_semibold().child(figure)))
      .child(this.chart(t, `${sv.name}-${kind}`, series));
    if (legend.length) {
      const row = h_flex().flex_wrap().gap_x(10).gap_y(2).text_size(11);
      for (const [color, name, value] of legend) {
        row.child(h_flex().gap(4).items_center()
          .child(div().size(7).rounded(2).bg(color))
          .child(div().text_color(t.dim).child(name))
          .child(div().font_family(MONO()).text_color(t.muted).child(value)));
      }
      col.child(row);
    }
    return col;
  }

  // A chart of percentages over the last KEEP: a line (and an area, for one series) per series.
  chart(t, key, series) {
    const H = 110, AXIS = 30, BOTTOM = 16;
    const box = div().id(`status-chart-${key}`).w_full().h(H).flex_none().relative()
      .on_size_change((sz, cx) => {
        const z = this.zoom();
        const next = { width: sz.width / z, height: sz.height / z };
        const was = this.sizes[key];
        if (!was || Math.abs(was.width - next.width) > 0.5 || Math.abs(was.height - next.height) > 0.5) { this.sizes[key] = next; cx.notify(); }
      });
    const sz = this.sizes[key];
    if (!sz) return box;
    const x0 = AXIS, x1 = sz.width - 4, y0 = 6, y1 = sz.height - BOTTOM;
    if (x1 - x0 < 20) return box;
    const now = store.at || Date.now();
    const x = (at) => x0 + (at - (now - KEEP)) / KEEP * (x1 - x0);
    const y = (v) => y1 - v / 100 * (y1 - y0);
    const full = (path, bg) => window.paint_path(path, bg).absolute().top(0).left(0).size_full();
    const dims = `${Math.round(sz.width)}|${Math.round(sz.height)}`;
    // The grid depends on the size alone: made once for it.
    const frame = this.shapes(`${key}/frame`, dims, () => {
      const grid = PathBuilder.stroke(1);
      for (const v of [25, 50, 75]) grid.move_to(x0, Math.round(y(v)) + 0.5).line_to(x1, Math.round(y(v)) + 0.5);
      const hundred = PathBuilder.stroke(1).move_to(x0, Math.round(y(100)) + 0.5).line_to(x1, Math.round(y(100)) + 0.5).dash_array([2, 3]).build();
      return { grid: grid.build(), hundred };
    });
    const paths = this.shapes(key, `${Math.floor(store.at / REDRAW)}|${dims}`, () => {
      const lines = series.map((s) => s.runs.map((r) => thin(r.map(([at, v]) => [x(at), y(v)]), STEP)).filter((pts) => pts.length > 1).map((pts) => {
        const line = PathBuilder.stroke(1.5).move_to(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) line.line_to(pts[i][0], pts[i][1]);
        const area = s.fill ? PathBuilder.fill().add_polygon([...pts, [pts[pts.length - 1][0], y1], [pts[0][0], y1]], true).build() : null;
        return { line: line.build(), area };
      }));
      return { lines };
    });
    if (frame) {
      box.child(full(frame.grid, fade(t.border, 0.6)));
      box.child(full(frame.hundred, t.border));
    }
    box.child(div().absolute().left(x0).top(y1).w(x1 - x0).h(1).bg(t.border));
    const label = (text) => div().absolute().text_size(10.5).text_color(t.dim).font_family(MONO()).whitespace_nowrap().child(text);
    box.child(label("100").left(0).w(AXIS - 6).text_right().top(y(100) - 7));
    box.child(label("50").left(0).w(AXIS - 6).text_right().top(y(50) - 7));
    for (const [m, text] of [[30, "30m"], [20, "20m"], [10, "10m"], [0, "now"]]) {
      const at = x(now - m * 60_000);
      box.child(div().absolute().left(at).top(y1).w(1).h(4).bg(t.border));
      box.child(m === 0 ? label(text).right(sz.width - x1).top(y1 + 3) : label(text).left(at + 3).top(y1 + 3));
    }
    series.forEach((s, i) => {
      for (const p of paths?.lines[i] ?? []) {
        if (p.area) box.child(full(p.area, Background.solid(s.color).opacity(0.18)));
        box.child(full(p.line, s.color));
      }
      // Its newest value, a dot; a server back after a gap starts as one too.
      const last = s.runs[s.runs.length - 1]?.at?.(-1);
      if (last) box.child(div().absolute().left(x(last[0]) - 2.5).top(y(last[1]) - 2.5).size(5).rounded(2.5).bg(s.color));
    });
    return box;
  }

  // A chart's shapes, made once for a sample and a size, and never while drawing: a draw that
  // makes them all at once runs past what Herdr allows a view, which then stays as it was. Until
  // the new ones are made, the last ones are drawn (one sample behind, a few pixels off).
  shapes(key, sig, make) {
    const had = this.paths.get(key);
    if (had?.sig !== sig) this.wanted.set(key, { sig, make });
    return had?.paths ?? null;
  }

  build(cx) {
    if (this.building || !this.wanted.size) return;
    this.building = true;
    cx.spawn(async (cx) => {
      let total = 0, worst = 0, made = 0;
      try {
        while (this.wanted.size) {
          const [key, job] = this.wanted.entries().next().value;
          this.wanted.delete(key);
          const began = Date.now();
          this.paths.set(key, { sig: job.sig, paths: job.make() });
          const took = Date.now() - began;
          total += took; made++;
          worst = Math.max(worst, took);
          await cx.sleep(0);
        }
      } finally {
        this.building = false;
        this.timing = { ...this.timing, charts: total, worst, made };
        cardTimings.set(this.host, this.timing);
        cx.notify();
      }
    });
  }
}
