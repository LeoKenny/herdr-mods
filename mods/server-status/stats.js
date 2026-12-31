// What the mod knows about a server, without Herdr: the probe it runs there, how its output
// reads, and the history kept for the charts. Kept apart from main.js so it runs under
// `node --test`.

// One run of this on the server prints everything a sample needs: /proc/stat twice, half a
// second apart (CPU use is the change between them), the memory totals, and one line per GPU.
// It has no single quote in it, so it can be sent to ssh inside one (`quote`).
export const PROBE = `cat /proc/sys/kernel/hostname
getconf _NPROCESSORS_ONLN
head -n 1 /proc/stat; sleep 0.5; head -n 1 /proc/stat
grep -E "^(MemTotal|MemAvailable):" /proc/meminfo
n=$(command -v nvidia-smi || ls /usr/lib/wsl/lib/nvidia-smi 2>/dev/null)
[ -n "$n" ] && "$n" --query-gpu=index,name,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits 2>/dev/null | sed "s/^/gpu, /"
true`;

export const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;

const OPTIONS = [
  "-o", "BatchMode=yes",
  "-o", "ConnectTimeout=5",
  "-o", "ControlMaster=auto",
  "-o", "ControlPath=~/.ssh/herdr-status-%C",
  "-o", "ControlPersist=120",
];

// The ssh call for a host: never asks for anything, gives up fast, and keeps one connection
// open between samples so each one is not a new handshake. "gpu-box via gateway" runs ssh on
// the gateway to reach the server, with the gateway's own keys and names.
export function sshArgs(entry, script = PROBE) {
  const [host, via] = entry.split(" via ");
  const remote = `sh -c ${quote(script)}`;
  if (!via) return [...OPTIONS, host, remote];
  return [...OPTIONS, via, ["ssh", ...OPTIONS, host, remote].map(quote).join(" ")];
}

// The name a host is shown by: its own, never the gateway's.
export const hostName = (entry) => entry.split(" via ")[0];

const num = (s) => {
  const v = Number(String(s).trim());
  return Number.isFinite(v) ? v : null;
};

// "cpu  user nice system idle iowait irq softirq steal guest guest_nice" → busy and total jiffies.
// Guest time is already counted in user and nice.
function jiffies(line) {
  const f = line.trim().split(/\s+/).slice(1, 9).map(Number);
  const total = f.reduce((a, b) => a + (b || 0), 0);
  const idle = (f[3] || 0) + (f[4] || 0);
  return { total, idle };
}

const MIB = 1024 * 1024;

// The probe's output as a sample: { host, cores, cpu, mem: { used, total }, gpus: [...] }. Bytes for
// memory; percentages 0 to 100, or null when the server doesn't say.
export function parse(text) {
  const lines = String(text).split("\n").map((l) => l.trimEnd()).filter(Boolean);
  const host = lines[0] && !lines[0].includes(" ") ? lines[0] : null;
  const cores = num(lines.find((l) => /^\d+$/.test(l)) ?? "");
  const cpus = lines.filter((l) => /^cpu\s/.test(l)).map(jiffies);
  let cpu = null;
  if (cpus.length >= 2) {
    const dt = cpus[1].total - cpus[0].total;
    if (dt > 0) cpu = clamp(100 * (1 - (cpus[1].idle - cpus[0].idle) / dt));
  }
  const kb = (k) => { const l = lines.find((x) => x.startsWith(`${k}:`)); return l ? num(l.split(/\s+/)[1]) : null; };
  const total = kb("MemTotal"), avail = kb("MemAvailable");
  const mem = total ? { used: (total - (avail ?? total)) * 1024, total: total * 1024 } : null;
  const gpus = lines.filter((l) => l.startsWith("gpu, ")).map((l) => {
    const [, index, name, util, used, tot] = l.split(",").map((s) => s.trim());
    const u = num(used), t = num(tot);
    return {
      index: num(index) ?? 0,
      name: name ?? "GPU",
      util: num(util) == null ? null : clamp(num(util)),
      mem: u != null && t ? { used: u * MIB, total: t * MIB } : null,
    };
  });
  return { host, cores: cores || null, cpu, mem, gpus };
}

const clamp = (v) => Math.max(0, Math.min(100, v));
export const pct = (m) => (m && m.total ? clamp(100 * m.used / m.total) : null);

// The history of one server: a list of { at, cpu, mem, gpus: [{ util, mem }] } in percent,
// oldest first, cut to `keep` ms.
export function record(history, sample, at, keep) {
  const next = history.filter((h) => h.at > at - keep);
  next.push({ at, cpu: sample.cpu, mem: pct(sample.mem), gpus: sample.gpus.map((g) => ({ util: g.util, mem: pct(g.mem) })) });
  return next;
}

// The points of one value over the history, as runs without gaps: a gap of more than `gap` ms
// between samples (the window was away, the server didn't answer) breaks the line.
export function runs(history, pick, gap) {
  const out = [];
  let cur = null, last = -Infinity;
  for (const h of history) {
    const v = pick(h);
    if (v == null || h.at - last > gap) { cur = null; }
    if (v != null) {
      if (!cur) { cur = []; out.push(cur); }
      cur.push([h.at, v]);
    }
    last = v == null ? -Infinity : h.at;
  }
  return out;
}

// A GPU is in use when it is working or something holds its memory (a model loaded and waiting
// counts). A desktop's own few hundred MB don't.
export const BUSY = 10;
export const inUse = (g) => (g.util ?? 0) >= BUSY || (pct(g.mem) ?? 0) >= BUSY;

// Points [x, y] in pixels thinned to one per `step` px of x: the mean of the points in each.
export function thin(points, step) {
  const out = [];
  let key = null, sx = 0, sy = 0, n = 0;
  const flush = () => { if (n) out.push([sx / n, sy / n]); };
  for (const [x, y] of points) {
    const k = Math.floor(x / step);
    if (k !== key) { flush(); key = k; sx = sy = n = 0; }
    sx += x; sy += y; n++;
  }
  flush();
  return out;
}

// The GPUs taken together: the mean of their use, memory summed, and how many are in use.
export function gpuTotals(gpus) {
  const utils = gpus.map((g) => g.util).filter((v) => v != null);
  const mems = gpus.map((g) => g.mem).filter(Boolean);
  return {
    util: utils.length ? utils.reduce((a, b) => a + b, 0) / utils.length : null,
    mem: mems.length ? { used: mems.reduce((a, m) => a + m.used, 0), total: mems.reduce((a, m) => a + m.total, 0) } : null,
    busy: gpus.filter(inUse).length,
    share: gpus.length ? 100 * gpus.filter(inUse).length / gpus.length : null,
  };
}

// "62G", "7.8G", "512M": bytes, short.
export function size(bytes) {
  if (bytes == null) return "–";
  const g = bytes / 1024 ** 3;
  if (g >= 1000) return `${(g / 1024).toFixed(g >= 10240 ? 0 : 1)}T`;
  if (g >= 10) return `${Math.round(g)}G`;
  if (g >= 1) return `${g.toFixed(1)}G`;
  return `${Math.round(bytes / MIB)}M`;
}

// The hosts file: a list of ssh names, "local" for this computer, and "name via gateway" (or
// { "host": name, "via": gateway }) for a server reached through another machine. Anything else
// falls back to this computer alone.
const NAME = /^[\w.@-]+$/;

// One server as the hosts file keeps it: "name", or "name via gateway"; null when either isn't a
// plain ssh name.
export function hostEntry(host, via) {
  const h = String(host ?? "").trim(), v = String(via ?? "").trim();
  if (!NAME.test(h) || (v && !NAME.test(v))) return null;
  return v ? `${h} via ${v}` : h;
}

export function readHosts(text) {
  try {
    const v = JSON.parse(text ?? "null");
    const list = Array.isArray(v) ? v : v?.hosts;
    const hosts = (list ?? []).map((h) => {
      if (h && typeof h === "object") return typeof h.host === "string" ? hostEntry(h.host, h.via) : null;
      if (typeof h !== "string") return null;
      const [a, b, ...rest] = h.trim().split(" via ");
      return rest.length ? null : hostEntry(a, b);
    }).filter(Boolean);
    return hosts.length ? [...new Set(hosts)] : ["local"];
  } catch {
    return ["local"];
  }
}

// The hosts of a file about to be rewritten. Throws on text that isn't JSON: readHosts' fallback,
// saved over a typo, would erase the other servers.
function hostsToEdit(text) {
  if (text?.trim()) {
    try { JSON.parse(text); } catch { throw new Error("hosts.json is not valid JSON; fix it first"); }
  }
  return readHosts(text);
}

// The hosts file with a server added (at the end) or taken out.
export function addHost(text, entry) {
  const hosts = hostsToEdit(text);
  return JSON.stringify(hosts.includes(entry) ? hosts : [...hosts, entry]);
}
export function removeHost(text, entry) {
  return JSON.stringify(hostsToEdit(text).filter((h) => h !== entry));
}

// How long to wait before probing a server again: `every` while it answers; after `fails` misses
// in a row, twice as long each time, never less than `every` and never more than `max`.
export const wait = (fails, every, max) => (fails > 0 ? Math.max(every, Math.min(max, every * 2 ** fails)) : every);
