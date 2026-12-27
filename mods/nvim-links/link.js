// Ctrl-click (Cmd-click on macOS) on a file path in a terminal opens it in the tab's
// herdr-nvim, at the line and column the path ends with (`src/app.ts:42`,
// `src/app.ts:42:7`, `src/app.ts(42,7)`, `src/app.ts#L42`). When the path Herdr found
// doesn't exist, the text of the link is tried too. Anything it can't open in nvim goes on
// ("pass") to the next handler, then to Herdr's own opener: folders, missing
// files, binaries and archives. A link in a terminal of another machine is a file there:
// herdr-nvim's controller opens it (`herdr-nvim.open`), in that tab's nvim.
import { appHome, exec, notify, run } from "herdr";

const BINARY = /\.(psd|sketch|fig|zip|gz|tgz|bz2|xz|zst|7z|rar|dmg|pkg|iso|exe|dll|so|dylib|a|o|class|jar|wasm|pyc|woff2?|ttf|otf|eot|mp3|mp4|m4a|mov|avi|mkv|webm|wav|flac|ogg|sqlite3?|db|pdf|docx?|xlsx?|pptx?|odt|ods|odp|png|jpe?g|gif|webp|bmp|tiff?|ico|heic)$/i;
const ANCHOR = /#L(\d+)(?:-L?\d+)?$/;
const RANGE = /:(\d+)-L?\d+$/;
const PLACE = /(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s*(\d+))?\)):?$/;

// herdr-nvim takes up to two numbers off the end of its target (line, column).
const NUMBERED = /:\+?\d+$/;

// Herdr gives no path for a file on another machine, so a `file:` link is read here.
function fromUri(raw) {
  const m = /^file:\/\/[^/]*(\/.*)$/i.exec(raw ?? "");
  if (!m) return raw;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

const count = (n) => (Number(n) > 0 ? Number(n) : null);

// The line and column (1-based) and the text without the place, e.g. `src/app.ts:42:7` -> 42, 7,
// `src/app.ts`.
function place(raw) {
  let text = raw ?? "";
  if (text.endsWith(".")) text = text.slice(0, -1);
  const lines = ANCHOR.exec(text) ?? RANGE.exec(text);
  if (lines) return { line: count(lines[1]), column: null, rest: text.slice(0, lines.index) };
  const m = PLACE.exec(text);
  if (!m) return { line: null, column: null, rest: text };
  return { line: count(m[1] ?? m[3]), column: count(m[2] ?? m[4]), rest: text.slice(0, m.index) };
}

// The files the link may mean, best first: the path Herdr found, the text without its place,
// then the whole text as a file name.
function candidates(link) {
  const raw = fromUri(link.raw);
  const own = place(raw);
  // A path Herdr found that itself ends in a number ("log-12:30") is no place in a file.
  const line = count(link.line) ?? (NUMBERED.test(link.path ?? "") ? null : own.line);
  const column = count(link.column) ?? (line === own.line ? own.column : null);
  return [
    { path: link.path, line, column: line ? column : null },
    { path: own.rest, line: own.line, column: own.line ? own.column : null },
    { path: raw, line: null, column: null },
  ];
}

// A relative path is relative to the terminal's folder, `~/` to `home`. Null when there is no
// absolute path.
function absolute(path, cwd, home) {
  if (home && path?.startsWith("~/")) path = `${home}${path.slice(1)}`;
  if (path && !path.startsWith("/") && cwd) path = `${cwd.replace(/\/+$/, "")}/${path.replace(/^\.\//, "")}`;
  return path?.startsWith("/") ? path : null;
}

async function isFile(path, on) {
  try {
    const r = await exec("test", ["-f", path], { timeout: 5000, on });
    return r.code === 0;
  } catch {
    return false;
  }
}

async function homeOn(machine) {
  const r = await exec("printenv", ["HOME"], { timeout: 5000, on: machine }).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() : null;
}

// The first candidate that is a file nvim can show, with its line and column.
async function find(link, cwd, machine) {
  // A binary Herdr found is what was clicked: no other reading of the text replaces it.
  if (BINARY.test(link.path ?? "")) return null;
  const tried = new Set();
  const home = machine && link.raw?.startsWith("~/") ? await homeOn(machine) : null;
  for (const candidate of candidates(link)) {
    const path = absolute(candidate.path, cwd, home);
    if (!path || tried.has(path) || BINARY.test(path)) continue;
    tried.add(path);
    if (await isFile(path, machine)) return { ...candidate, path };
  }
  return null;
}

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || !source?.tab) return "pass";
  const machine = source.machine ?? null;
  const found = await find(link, source.cwd, machine);
  if (!found) return "pass";
  const { path, line, column } = found;
  // A name that itself ends in a number gets both numbers, so neither is taken from the name.
  let target = path;
  if (NUMBERED.test(path)) target = `${path}:${line ?? 1}:${column ?? 1}`;
  else if (line) target = column ? `${path}:${line}:${column}` : `${path}:${line}`;
  if (machine) {
    const tab = source.tab.includes("/") ? source.tab : `${machine}/${source.tab}`;
    run(`herdr-nvim.open:${tab}:${encodeURIComponent(target)}`);
    return "handled";
  }
  const args = ["open", "--tab", source.tab];
  if (source.space) args.push("--space", source.space);
  args.push(target);
  const r = await exec(`${appHome()}/mods/herdr-nvim/bin/herdr-nvim`, args, { timeout: 15000 }).catch((e) => ({ code: 1, stderr: String(e) }));
  if (r.code !== 0) notify({ title: "herdr-nvim", body: r.stderr || `Could not open ${path}`, level: "error" });
  return "handled";
}
