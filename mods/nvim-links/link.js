// Ctrl-click (Cmd-click on macOS) on a file path in a terminal opens it in the tab's
// herdr-nvim, at the line and column the path ends with (`src/app.ts:42`,
// `src/app.ts:42:7`, `src/app.ts(42,7)`, `src/app.ts#L42`). When the path Herdr found
// doesn't exist, the text of the link is tried too. Anything it can't open in nvim goes on
// ("pass") to the next handler, then to Herdr's own opener: folders, missing
// files, binaries and archives, paths on another machine.
import { appHome, exec, notify } from "herdr";

const BINARY = /\.(psd|sketch|fig|zip|gz|tgz|bz2|xz|zst|7z|rar|dmg|pkg|iso|exe|dll|so|dylib|a|o|class|jar|wasm|pyc|woff2?|ttf|otf|eot|mp3|mp4|m4a|mov|avi|mkv|webm|wav|flac|ogg|sqlite3?|db|pdf|docx?|xlsx?|pptx?|odt|ods|odp|png|jpe?g|gif|webp|bmp|tiff?|ico|heic)$/i;
const ANCHOR = /#L(\d+)(?:-L?\d+)?$/;
const RANGE = /:(\d+)-L?\d+$/;
const PLACE = /(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s*(\d+))?\)):?$/;

// herdr-nvim takes up to two numbers off the end of its target (line, column).
const NUMBERED = /:\+?\d+$/;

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
  const own = place(link.raw);
  // A path Herdr found that itself ends in a number ("log-12:30") is no place in a file.
  const line = count(link.line) ?? (NUMBERED.test(link.path ?? "") ? null : own.line);
  const column = count(link.column) ?? (line === own.line ? own.column : null);
  return [
    { path: link.path, line, column: line ? column : null },
    { path: own.rest, line: own.line, column: own.line ? own.column : null },
    { path: link.raw, line: null, column: null },
  ];
}

// A relative path is relative to the terminal's folder. Null when there is no absolute path.
function absolute(path, cwd) {
  if (path && !path.startsWith("/") && cwd) path = `${cwd.replace(/\/+$/, "")}/${path.replace(/^\.\//, "")}`;
  return path?.startsWith("/") ? path : null;
}

async function isFile(path) {
  try {
    const r = await exec("test", ["-f", path], { timeout: 5000 });
    return r.code === 0;
  } catch {
    return false;
  }
}

// The first candidate that is a file nvim can show, with its line and column.
async function find(link, cwd) {
  // A binary Herdr found is what was clicked: no other reading of the text replaces it.
  if (BINARY.test(link.path ?? "")) return null;
  const tried = new Set();
  for (const candidate of candidates(link)) {
    const path = absolute(candidate.path, cwd);
    if (!path || tried.has(path) || BINARY.test(path)) continue;
    tried.add(path);
    if (await isFile(path)) return { ...candidate, path };
  }
  return null;
}

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || !source?.tab || source.machine) return "pass";
  const found = await find(link, source.cwd);
  if (!found) return "pass";
  const { path, line, column } = found;
  // A name that itself ends in a number gets both numbers, so neither is taken from the name.
  let target = path;
  if (NUMBERED.test(path)) target = `${path}:${line ?? 1}:${column ?? 1}`;
  else if (line) target = column ? `${path}:${line}:${column}` : `${path}:${line}`;
  const args = ["open", "--tab", source.tab];
  if (source.space) args.push("--space", source.space);
  args.push(target);
  const r = await exec(`${appHome()}/mods/herdr-nvim/bin/herdr-nvim`, args, { timeout: 15000 }).catch((e) => ({ code: 1, stderr: String(e) }));
  if (r.code !== 0) notify({ title: "herdr-nvim", body: r.stderr || `Could not open ${path}`, level: "error" });
  return "handled";
}
