// Move a tab, with its running terminals, to another space on the same
// machine, or to a new space there. Opens on the focused tab (or props().target.id).
// Type to filter, ↑/↓ and Enter to pick, Esc to leave. The work is done by
// ~/.local/bin/herdr-move-tab: it parks each terminal and relabels it into
// the target space, so Herdr adopts it there as a new tab. Splits and mod
// panes of the tab aren't carried over.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, focused, run, exec, home, theme, props, closeOverlay, notify } from "herdr";

export default class MoveTab extends View {
  init(_props, cx) {
    this.filter = "";
    this.at = 0;
    this.busy = false;
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Space…" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); this.at = 0; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.move(this.rows()[this.at], cx));
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
  }

  close() {
    closeOverlay(props().overlay);
  }

  // The tab to move and the space it's in.
  source() {
    const id = props()?.target?.id ?? focused()?.tab;
    for (const s of spaces()) {
      const tab = s.tabs.find((t) => t.id === id);
      if (tab) return { space: s, tab };
    }
    return null;
  }

  rows() {
    const src = this.source();
    if (!src) return [];
    const f = this.filter.toLowerCase();
    const out = spaces()
      .filter((s) => s.id !== src.space.id && s.machine === src.space.machine)
      .filter((s) => !f || s.name.toLowerCase().includes(f))
      .map((s) => ({ kind: "space", space: s }));
    out.push({ kind: "new", machine: src.space.machine });
    return out;
  }

  move(r, cx) {
    const src = this.source();
    if (!r || !src || this.busy) return;
    this.busy = true;
    cx.notify();
    const args = [src.tab.id, r.kind === "new" ? "new" : r.space.id, `--name=${src.tab.named ? src.tab.name : ""}`];
    cx.spawn(async () => {
      let err = null;
      try {
        const res = await exec(`${home()}/.local/bin/herdr-move-tab`, args, { timeout: 120_000 }); // another machine is slow to answer
        if (res.code !== 0) err = (res.stderr || res.stdout).trim();
      } catch (e) {
        err = String(e);
      }
      this.close();
      if (err) notify({ title: "Couldn't move the tab", body: err, level: "error" });
    });
  }

  render() {
    const t = theme();
    const src = this.source();
    const rows = this.rows();
    this.at = Math.max(0, Math.min(this.at, rows.length - 1));

    const row = (r, i) => {
      const on = i === this.at;
      const label = r.kind !== "new" ? r.space.name : r.machine ? `New space on ${r.machine}` : "New space";
      const tabs = r.kind === "new" ? "" : `${r.space.tabs.length} tab${r.space.tabs.length === 1 ? "" : "s"}`;
      return h_flex()
        .id(r.kind === "new" ? "mt-new" : `mt-${r.space.id}`)
        .mx(4)
        .px(10)
        .h(32)
        .flex_none()
        .rounded(7)
        .gap(10)
        .items_center()
        .cursor_pointer()
        .when(on, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.move(r, cx))
        .child(div().w(12).text_color(t.dim).child(r.kind === "new" ? "+" : "→"))
        .child(div().flex_1().truncate().text_color(r.kind === "new" ? t.muted : t.foreground).child(label))
        .child(div().text_size(11).text_color(t.dim).child(tabs));
    };

    const title = src ? `Move “${src.tab.name}” from ${src.space.name} to…` : "No tab to move";

    return v_flex()
      .id("move-tab")
      .track_focus(this.handle)
      .size_full()
      .min_h(0)
      .p(18)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .on_key_down((e, cx) => {
        const k = e.key;
        if (k === "escape") return this.close();
        if (!rows.length) return;
        if (k === "down") this.at = (this.at + 1) % rows.length;
        else if (k === "up") this.at = (this.at + rows.length - 1) % rows.length;
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex().items_center().gap(8)
          .child(div().flex_1().truncate().text_size(15).font_semibold().text_color(t.foreground).child(title))
          .child(div().text_size(11).text_color(t.dim).child(this.busy ? "moving…" : "Esc")),
      )
      .child(
        h_flex().h(36).flex_none().px(10).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
          .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)),
      )
      .child(
        v_flex().id("mt-list").flex_1().min_h(0).overflow_y_scroll().gap(2)
          .children(src ? rows.map(row) : []),
      )
      .child(div().text_size(11).text_color(t.dim).child("Terminals keep running. The tab's split layout isn't kept."));
  }
}
