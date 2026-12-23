// Ctrl-click (Cmd-click on macOS) on a file path in a terminal opens it in the tab's
// herdr-nvim, at the line the path ends with (`src/app.ts:42`, `src/app.ts:42:7`,
// `src/app.ts(42,7)`, `src/app.ts#L42`). Anything it can't open in nvim goes on
// ("pass") to the next handler, then to Herdr's own opener: folders, missing
// files, binaries and archives, paths on another machine.
import { appHome, exec, notify } from "herdr";

const BINARY = /\.(psd|sketch|fig|zip|gz|tgz|bz2|xz|zst|7z|rar|dmg|pkg|iso|exe|dll|so|dylib|a|o|class|jar|wasm|pyc|woff2?|ttf|otf|eot|mp3|mp4|m4a|mov|avi|mkv|webm|wav|flac|ogg|sqlite3?|db|pdf|docx?|xlsx?|pptx?|odt|ods|odp|png|jpe?g|gif|webp|bmp|tiff?|ico|heic)$/i;
const ANCHOR = /#L(\d+)(?:-L?\d+)?$/;
const RANGE = /:(\d+)-L?\d+$/;
const PLACE = /(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s*(\d+))?\)):?$/;

const count = (n) => (Number(n) > 0 ? Number(n) : null);

// The line (1-based) and the text without the place, e.g. `src/app.ts:42` -> 42, `src/app.ts`.
function place(raw) {
  let text = raw ?? "";
  if (text.endsWith(".")) text = text.slice(0, -1);
  const lines = ANCHOR.exec(text) ?? RANGE.exec(text);
  if (lines) return { line: count(lines[1]), rest: text.slice(0, lines.index) };
  const m = PLACE.exec(text);
  if (!m) return { line: null, rest: text };
  return { line: count(m[1] ?? m[3]), rest: text.slice(0, m.index) };
}

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || !source?.tab || source.machine) return "pass";
  const own = place(link.raw);
  // A path Herdr found that itself ends in a number ("log-12:30") is no place in a file.
  const line = link.line ?? (/:\d+$/.test(link.path ?? "") ? null : own.line);
  let path = link.path ?? own.rest;
  // A relative path is relative to the terminal's folder.
  if (path && !path.startsWith("/") && source.cwd) path = `${source.cwd.replace(/\/+$/, "")}/${path.replace(/^\.\//, "")}`;
  if (!path || !path.startsWith("/") || BINARY.test(path)) return "pass";
  try {
    const r = await exec("test", ["-f", path], { timeout: 5000 });
    if (r.code !== 0) return "pass";
  } catch {
    return "pass";
  }
  // herdr-nvim takes up to two numbers off the end (line, column), so a name that itself ends in
  // one ("log-12:30") gets both.
  const target = /:\d+$/.test(path) ? `${path}:${line ?? 1}:1` : line ? `${path}:${line}` : path;
  const args = ["open", "--tab", source.tab];
  if (source.space) args.push("--space", source.space);
  args.push(target);
  const r = await exec(`${appHome()}/mods/herdr-nvim/bin/herdr-nvim`, args, { timeout: 15000 }).catch((e) => ({ code: 1, stderr: String(e) }));
  if (r.code !== 0) notify({ title: "herdr-nvim", body: r.stderr || `Could not open ${path}`, level: "error" });
  return "handled";
}
