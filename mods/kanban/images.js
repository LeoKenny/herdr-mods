// Images of cards: pasted or dropped, given to the `kanban` command, and drawn.
//
// image() draws only files below the app's folder. The images of this computer's boards are there; a copy is
// made of those of another machine, and of the ones of a card that is still being typed.

import { div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, appHome, notify } from "herdr";
import { args, localId } from "./board.js";
import { change, fetchImage } from "./store.js";
import { iconButton } from "./ui.js";

const DATA = "data/kanban";
const absolute = (path) => `${appHome()}/${path}`;
const say = (e) => notify({ title: "Kanban", body: e?.message ?? String(e), level: "error" });

// ------------------------------------------------------------------------------------ the clipboard

// Windows' clipboard, from WSL: the word "image" and a PNG, or "files" and the paths of copied files, all in base64.
const WINDOWS = `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$c = [System.Windows.Forms.Clipboard]
if ($c::ContainsFileDropList()) {
  'files'
  $c::GetFileDropList() | ForEach-Object { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_)) }
} else {
  $m = $c::GetData('PNG')
  if ($m -isnot [IO.MemoryStream] -and $c::ContainsImage()) {
    $m = New-Object IO.MemoryStream
    $c::GetImage().Save($m, [Drawing.Imaging.ImageFormat]::Png)
  }
  if ($m -is [IO.MemoryStream]) { 'image'; [Convert]::ToBase64String($m.ToArray()) }
}`;

// Puts the clipboard's image in $1/pasted.png and prints that path, or prints the paths of the copied files.
const PASTE = `
f=$1/pasted.png
if grep -qi microsoft /proc/version 2>/dev/null; then
  known=1
  p=$(command -v powershell.exe) || p=/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe
  "$p" -NoProfile -STA -Command "$2" 2>/dev/null | tr -d '\\r' > "$f.txt"
  case $(head -n 1 "$f.txt") in
    image) tail -n +2 "$f.txt" | base64 -d > "$f"; echo "$f"; exit;;
    files) tail -n +2 "$f.txt" | while read -r one; do wslpath -u "$(echo "$one" | base64 -d)"; done; exit;;
  esac
fi
if command -v wl-paste >/dev/null; then known=1; types="wl-paste --list-types"; get="wl-paste --type"
elif command -v xclip >/dev/null; then known=1; types="xclip -selection clipboard -o -t TARGETS"; get="xclip -selection clipboard -o -t"
else [ "$known" ] && exit 3; exit 4; fi
have=$($types 2>/dev/null)
for type in image/png image/jpeg image/webp image/gif; do
  if echo "$have" | grep -qx "$type"; then $get $type > "$f" && echo "$f"; exit; fi
done
exit 3`;

// ------------------------------------------------------------------------------- images on their way

// What a card is to get. `used`: something was pasted or dropped; `busy` ends when it is all in `items`, each
// { path, dir, src }: the file, its folder below the app's, and what image() draws.
export const newBatch = () => ({ items: [], used: false, busy: Promise.resolve() });

const isImage = (path) => /\.(png|jpe?g|gif|webp)$/i.test(path);

let made = 0;
async function folder() {
  const dir = `${DATA}/incoming/${Date.now()}-${++made}`;
  // What a crash left there goes after a day.
  const r = await exec("sh", ["-c", 'mkdir -p "$1" && find "$2" -mindepth 1 -maxdepth 1 -mtime +1 -exec rm -rf {} +', "sh", absolute(dir), absolute(`${DATA}/incoming`)]);
  if (r.code !== 0) throw new Error(r.stderr.trim());
  return dir;
}

const remove = (dir) => exec("rm", ["-rf", "--", absolute(dir)]).catch(() => {});

async function copy(path) {
  const name = path.split("/").pop();
  if (!isImage(name)) throw new Error(`${name} isn't a PNG, JPEG, GIF or WebP image.`);
  const dir = await folder(), kept = `${dir}/${name.replace(/[^\w.-]+/g, "-")}`;
  const r = await exec("cp", ["--", path, absolute(kept)]);
  if (r.code !== 0) { await remove(dir); throw new Error(r.stderr.trim() || `${name} can't be read.`); }
  return { path: absolute(kept), dir, src: kept, name };
}

async function paste() {
  const dir = await folder(), at = `${dir}/pasted.png`;
  const r = await exec("sh", ["-c", PASTE, "sh", absolute(dir), WINDOWS]);
  const found = r.stdout.split("\n").filter(Boolean);
  if (found[0] === absolute(at)) return [{ path: found[0], dir, src: at, name: "pasted.png" }];
  await remove(dir);
  if (r.code === 4) throw new Error("To paste images, install wl-clipboard or xclip. You can also drop image files here.");
  if (!found.length) throw new Error("There is no image on the clipboard.");
  return copyAll(found);
}

async function copyAll(paths) {
  const items = [];
  for (const path of paths) {
    try { items.push(await copy(path)); } catch (e) { say(e); }
  }
  return items;
}

function take(batch, cx, get) {
  if (!batch) return;
  batch.used = true;
  const before = batch.busy;
  batch.loading = (batch.loading ?? 0) + 1;
  batch.busy = (async () => {
    await before;
    try { batch.items.push(...await get()); } catch (e) { say(e); }
    batch.loading--;
  })();
  const done = batch.busy;
  cx.spawn(async (cx) => { await done; cx.notify(); });
  cx.notify();
}

export const pasteInto = (batch, cx) => take(batch, cx, paste);
export const dropInto = (batch, paths, cx) => take(batch, cx, () => copyAll(paths));

// Nobody takes these any more.
export async function dropBatch(batch) {
  await batch.busy;
  for (const { dir } of batch.items.splice(0)) await remove(dir);
}

// Gives a card what is in a batch, one after the other. Returns the card as it is then.
export async function attach(space, card, batch) {
  await batch.busy;
  for (const { path, name } of batch.items) {
    try {
      card = await (space.machine ? change(space, args.sendImage(card.id, name), 300_000, path) : change(space, args.addImage(card.id, path)));
    } catch (e) {
      notify({ title: `Kanban #${card.id}`, body: `${name} wasn't added: ${e?.message ?? e}`, level: "error" });
    }
  }
  await dropBatch(batch);
  return card;
}

// ------------------------------------------------------------------------------------------ drawing

const place = (space, card, file) => (space.machine
  ? `${DATA}/seen/${encodeURIComponent(space.machine)}/${localId(space)}/${card.id}/${file}`
  : `${DATA}/images/${localId(space)}/${card.id}/${file}`);

// Copies the images of the open card from another machine, for as long as they are looked at now and then.
export function fetchShown(view, cx) {
  const space = view.space, card = view.openId != null && space?.machine ? view.card(view.openId) : null;
  for (const { file } of card?.images ?? []) {
    const at = place(space, card, file);
    if (view.fetched.has(at)) continue;
    view.fetched.set(at, "loading");
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", 'mkdir -p "$(dirname "$1")" && find "$2" -type f -mtime +30 -delete; test -f "$1" && touch "$1"', "sh", absolute(at), absolute(`${DATA}/seen`)]);
        if (r.code !== 0) await fetchImage(space, card.id, file, absolute(at));
        view.fetched.set(at, "ready");
      } catch (e) {
        view.fetched.set(at, "failed");
        say(e);
      }
      cx.notify();
    });
  }
}

const box = (t) => v_flex().size(84).flex_none().items_center().justify_center().rounded(7).border_1().border_color(t.border).bg(t.background).overflow_hidden();
const note = (t, text) => box(t).child(div().text_size(11).text_color(t.dim).child(text));

function thumb(view, t, id, name, src, tip, drop) {
  return box(t).id(id).relative().cursor_pointer().hover((s) => s.border_color(t.accent)).tooltip(tip)
    .on_click((_e, cx) => { view.viewing = { src, name }; view.handle.focus(); cx.notify(); })
    .child(image(src).size_full())
    .child(div().absolute().top(2).right(2).rounded(6).bg(t.popover).child(iconButton(t, { id: `${id}-rm`, name: "close", size: 11, tip: "Remove this image", run: drop })));
}

const row = (all) => h_flex().flex_none().flex_wrap().gap(8).children(all);

// The images of the card that is being typed.
export function thumbs(view, t, batch) {
  if (!batch.items.length && !batch.loading) return [];
  return [row([
    ...batch.items.map((x) => thumb(view, t, `kb-new-image-${x.dir.split("/").pop()}`, x.name, x.src, x.name, (cx) => {
      batch.items = batch.items.filter((y) => y !== x);
      remove(x.dir);
      cx.notify();
    })),
    ...(batch.loading ? [note(t, "Adding")] : []),
  ])];
}

// The images of the open card.
export function imagesPart(view, t, card) {
  const images = card.images ?? [], adding = view.attaching.get(card.id) > 0;
  const shown = images.map(({ file, by }) => {
    const src = place(view.space, card, file), state = view.space.machine ? view.fetched.get(src) ?? "loading" : "ready";
    if (state !== "ready") return note(t, state === "failed" ? "Not loaded" : "Loading");
    return thumb(view, t, `kb-image-${file}`, file, src, by === "agent" ? `${file}, by an agent` : file, (cx) => view.removeImage(card, file, cx));
  });
  return v_flex().flex_none().gap(6)
    .child(h_flex().h(22).gap(10).items_center().child(div().text_size(11).font_semibold().text_color(t.dim).child("IMAGES"))
      .child(div().text_size(11).text_color(t.dim).child("Ctrl-V pastes one, or drop files here.")))
    .children(shown.length || adding ? [row([...shown, ...(adding ? [note(t, "Adding")] : [])])] : []);
}

// One image over the whole board, until a click or Esc.
export const viewer = (view, t) => v_flex().id("kb-viewer").absolute().inset_0().p(24).gap(10).items_center().bg("#000000cc").cursor_pointer()
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .on_mouse_move((_e, cx) => cx.stop_propagation())
  .on_click((_e, cx) => { view.viewing = null; cx.notify(); })
  .child(image(view.viewing.src).flex_1().min_h(0).w_full())
  .child(div().flex_none().text_size(11).text_color("#cccccc").child(view.viewing.name));
