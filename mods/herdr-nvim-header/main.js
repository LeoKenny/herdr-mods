// herdr-nvim's pane header: the app's own pane header (pane-base.js, the
// shipped `mods/pane/main.js` as install found it; a mod can't import
// another mod's files) with one button on the tab's nvim and its preview:
// - on herdr-nvim's nvim pane, while nvim's file is markdown, an image or an
//   SVG: Preview (the file rendered in nvim's place);
// - on the preview pane: Source (nvim back as it was); for an
//   image or an SVG it reads "nvim", there being no source to show.
// Every other pane's header is the shipped one, unchanged.
//
// nvim's file comes from what the tab's nvim tells the tree (`app-current`'s
// `watch` file, lua/herdr-nvim/app.lua `write_state`), watched for changes.
// For a tab on another machine, `app-current` runs there and the file is read
// there (polled, since its folder can't be watched from here).
//
// The button only asks herdr-nvim's controller for the swap
// (`herdr-nvim.swap:<tab>:<file>`, mods/herdr-nvim sync.js `startSwap`).

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, exec, panes, props, readTextFile, run, shared, spaces, terminals, theme, watchFolder } from "herdr";
import Pane from "./pane-base.js";

const KINDS = {
  md: "markdown", markdown: "markdown", mdx: "markdown",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", bmp: "image", ico: "image", svg: "image",
};
const kindOf = (path) => KINDS[/\.([^./]+)$/.exec(path ?? "")?.[1]?.toLowerCase()] ?? null;
const basename = (p) => p.replace(/^.*\//, "");
const dirname = (p) => p.replace(/\/[^/]*$/, "") || "/";
const bin = () => `${appHome()}/mods/herdr-nvim/bin/herdr-nvim`;

// The machine an id lives on ("duat/tb12" -> "duat"), or null for this one.
const machineOf = (id) => {
  const i = typeof id === "string" ? id.indexOf("/") : -1;
  return i > 0 ? id.slice(0, i) : null;
};
const bare = (id) => {
  const m = machineOf(id);
  return m ? id.slice(m.length + 1) : id;
};

// herdr-nvim's binary, here or on `machine` (as mods/herdr-nvim lib.js `runBin` does).
const runBin = (args, machine) =>
  machine
    ? exec("sh", ["-c", 'exec "$HOME/.config/herdr-app/mods/herdr-nvim/bin/herdr-nvim" "$@"', "herdr-nvim", ...args], { on: machine })
    : exec(bin(), args);

// How long a failed first look waits before asking again.
const RETRY_MS = 2000;
// How often a file on another machine is read again (its folder can't be watched from here).
const REMOTE_POLL_MS = 1500;

export default class Header extends Pane {
  init() {
    super.init();
    this.file = null; // nvim's file, on herdr-nvim's nvim pane
    this.watching = null;
  }

  // The view is gone: its watch loop ends.
  async close(cx) {
    this.closed = true;
    await super.close?.(cx);
  }

  // What this pane is to herdr-nvim: {role: "nvim", tab} (the tab's nvim),
  // {role: "preview", tab, file}, or null.
  role() {
    const { pane, terminal } = props() ?? {};
    if (terminal) {
      const tab = terminals().find((t) => t.address === terminal)?.labels?.["herdr-nvim.sidebar"];
      // A label names its tab on the terminal's own machine, bare: qualify it, as the app's ids are.
      const m = machineOf(terminal);
      return tab ? { role: "nvim", tab: m && !machineOf(tab) ? `${m}/${tab}` : tab, terminal } : null;
    }
    const p = panes().find((x) => x.pane === pane);
    if (p?.terminal !== null || p?.mod !== "herdr-nvim") return null;
    return { role: "preview", tab: p.tab, file: (shared("herdr-nvim.previews") ?? {})[p.tab] ?? null };
  }

  // The preview's header names its file, as nvim's does.
  // (The shipped header's `me()`, if this app's version still has one: the
  // install copies whatever it ships as pane-base.js.)
  me() {
    const p = typeof super.me === "function" ? super.me() : null;
    const r = p && this.role();
    return r?.role === "preview" && r.file ? { ...p, title: `Preview · ${basename(r.file)}` } : p;
  }

  // The context herdr-nvim takes. On another machine its ids go bare, as the
  // tree sends them (the machine is named by `runBin`).
  ctxOf(r) {
    const machine = machineOf(r.terminal) ?? machineOf(r.tab);
    const id = (x) => (machine && x ? bare(x) : x);
    const space = spaces().find((s) => s.tabs.some((t) => t.id === r.tab))?.id;
    return JSON.stringify({ space: id(space), tab: id(r.tab), terminal: id(r.terminal ?? null), cwd: null });
  }

  // nvim's file, followed: the first look asks `app-current` where the tab's
  // nvim writes it, then the header watches that file. A first look that
  // fails (nvim just starting, a slow moment) is tried again a little later.
  follow(r, cx) {
    if (this.watching) return;
    this.watching = "starting";
    cx.spawn(async (cx) => {
      const machine = machineOf(r.terminal) ?? machineOf(r.tab);
      const out = await runBin(["app-current", "--ctx", this.ctxOf(r)], machine).catch(() => null);
      let at = null;
      try { at = out?.code === 0 ? JSON.parse(out.stdout) : null; } catch {}
      this.file = at?.file ?? null;
      cx.notify();
      if (!at?.watch) {
        await cx.sleep(RETRY_MS);
        this.watching = null;
        return cx.notify();
      }
      this.watching = at.watch;
      while (!this.closed) {
        if (machine) {
          // A folder on another machine can't be watched from here: read the file again now and then.
          await cx.sleep(REMOTE_POLL_MS);
        } else {
          // The folder holds every tab's file: only this tab's matters (a
          // batch naming the folder itself may be anything).
          const changed = await watchFolder(dirname(at.watch));
          if (this.closed) return;
          if (changed.length && !changed.some((p) => p.startsWith(at.watch) || p === dirname(at.watch))) continue;
        }
        if (this.closed) return;
        const text = await readTextFile(at.watch, { on: machine }).catch(() => null);
        let file = null;
        try { file = (text && JSON.parse(text).file) || null; } catch {}
        if (file !== this.file) { this.file = file; cx.notify(); }
      }
    });
  }

  // herdr-nvim's controller (mods/herdr-nvim sync.js `startSwap`) does the
  // swap, so it knows the tab is mid-swap: Preview names the file, Source
  // names none.
  swap(r) {
    const file = r.role === "nvim" ? this.file : "";
    run(`herdr-nvim.swap:${r.tab}:${encodeURIComponent(file ?? "")}`);
  }

  render(cx) {
    const head = super.render(cx);
    const r = this.role();
    if (r?.role === "nvim") this.follow(r, cx);
    const label =
      r?.role === "nvim" ? (kindOf(this.file) ? "Preview" : null)
      : r?.role === "preview" ? (kindOf(r.file) === "image" ? "nvim" : "Source")
      : null;
    if (!label) return head;
    const t = theme();
    // Its own slot at the right end, outside the shipped header: that one's
    // hover buttons (split, zoom, close) and its truncation never cover or
    // push away the button.
    return h_flex()
      .size_full()
      .child(div().flex_1().min_w(0).h_full().child(head))
      .child(
        h_flex()
          .flex_none()
          .h_full()
          .pr(8)
          .pl(4)
          .items_center()
          .bg(t.background)
          .border_b(1)
          .border_color(t.border)
          .child(
            div()
              .id(`hn-swap-${props()?.pane}`)
              .px(8)
              .h(20)
              .flex()
              .items_center()
              .rounded(5)
              .border_1()
              .border_color(t.border)
              .text_size(11.5)
              .font_medium()
              .text_color(t.foreground)
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.swap(r);
              })
              .child(label),
          ),
      );
  }
}
