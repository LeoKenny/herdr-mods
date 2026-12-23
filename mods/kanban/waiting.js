// How many cards wait for the user, in every space: the row in the sidebar (props `{role: "side"}`) and
// the list it opens (`{role: "waiting"}`). Each machine is asked once every EVERY ms.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, layout, theme, props, window, openOverlay, closeOverlay, watchFolder, checking } from "herdr";
import { waitingGroups, columnName, COLUMNS } from "./board.js";
import { BOARDS, loadWaiting } from "./store.js";
import { serveRequests, lookAgain } from "./requests.js";
import { keepFirst, showBoard } from "./tabs.js";
import { icon } from "./ui.js";

const EVERY = 20_000;
const WIDTH = 340, HEAD = 38, GROUP = 28, ROW = 44, LINE = 26, TALLEST = 480;

// Shared by the row, the list and the boards: they run in one copy of this module.
const state = { read: new Map(), at: new Map(), reading: new Set(), offline: new Set(), version: 0 };

// A board changed on a machine: count again at the next tick.
export const recount = (machine) => state.at.delete(machine ?? null);

async function read(machine) {
  if (state.reading.has(machine)) return;
  state.reading.add(machine);
  state.at.set(machine, Date.now());
  let boards = null;
  try { boards = await loadWaiting(machine); } catch {}
  state.reading.delete(machine);
  keep(machine, boards);
}

function keep(machine, boards) {
  if (state.read.has(machine) && JSON.stringify(state.read.get(machine)) === JSON.stringify(boards)) return;
  state.read.set(machine, boards);
  state.version++;
}

function tick(cx) {
  if (window()?.visible === false) return;
  const known = machines();
  for (const machine of state.read.keys()) {
    if (!known.some((m) => m.name === machine)) { state.read.delete(machine); state.version++; } // removed from Herdr
  }
  for (const { name, layout } of known) {
    if (layout === "unavailable") { // Herdr knows it is offline: don't wait for it
      state.offline.add(name);
      keep(name, null);
      continue;
    }
    if (state.offline.delete(name)) state.at.delete(name); // back: ask now
    if (Date.now() - (state.at.get(name) ?? 0) >= EVERY) cx.spawn(async () => { await read(name); });
  }
}

const groups = () => waitingGroups(state.read, spaces());
const colorOf = (column) => COLUMNS.find((c) => c.id === column).color;
const machineName = (machine) => machine ?? "this computer";

const widthOf = (node, id) => (!node || typeof node !== "object" ? null
  : node.id === id ? node.size?.px ?? null
  : (node.children ?? []).reduce((found, child) => found ?? widthOf(child, id), null));

// The row in the sidebar.
export class Counter {
  constructor(cx) {
    this.seen = -1;
    if (checking()) return;
    tick(cx);
    cx.timer.every(1_000, (cx) => {
      keepFirst(spaces());
      serveRequests(cx);
      tick(cx);
      if (state.version !== this.seen) cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(BOARDS()); } catch { await cx.sleep(5_000); continue; }
        recount(null);
        lookAgain(null);
      }
    });
  }

  open() {
    const { groups: g, closed, offline } = groups();
    const height = HEAD + g.reduce((h, x) => h + GROUP + x.cards.length * ROW, 0) + (closed.length + offline.length) * LINE + (g.length ? 0 : 34) + 10;
    openOverlay({ mod: "kanban", kind: "popup", width: WIDTH, height: Math.min(TALLEST, height), props: { role: "waiting" } });
  }

  render() {
    this.seen = state.version;
    const t = theme(), { review, stuck, offline } = groups();
    const narrow = (widthOf(layout(), "sidebar") ?? 999) < 160;
    const count = (column, n) => h_flex().gap(4).items_center()
      .child(icon(column, 13, n ? colorOf(column)(t) : t.dim))
      .child(div().text_size(11.5).text_color(n ? colorOf(column)(t) : t.dim).when(n > 0, (el) => el.font_semibold()).child(String(n)));
    const tip = [`Waiting for you: ${review} in Review, ${stuck} in Stuck`, ...offline.map((m) => `${machineName(m)} doesn't answer`)].join("\n");
    const el = h_flex().id("kb-count").size_full().px(narrow ? 4 : 16).gap(narrow ? 5 : 12).items_center().cursor_pointer()
      .when(narrow, (el) => el.justify_center()).hover((s) => s.bg(t.hover)).tooltip(tip).on_click(() => this.open());
    if (narrow) {
      const n = review + stuck, column = stuck ? "stuck" : "review";
      return el.child(n ? div().text_size(11.5).font_semibold().text_color(colorOf(column)(t)).child(String(n)) : icon("board", 13, t.dim));
    }
    return el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child("Kanban"))
      .when(offline.length > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child(`${offline.length} offline`)))
      .child(count("review", review)).child(count("stuck", stuck));
  }
}

// The list the row opens; a click on a card goes to it on its board.
export class WaitingList {
  constructor(cx) {
    this.seen = -1;
    if (!checking()) cx.timer.every(500, (cx) => { if (state.version !== this.seen) cx.notify(); });
  }

  render() {
    this.seen = state.version;
    const t = theme(), { groups: g, closed, offline } = groups();
    const go = (space, card) => { closeOverlay(props().overlay); showBoard(space, card); };
    const line = (text) => div().h(LINE).flex_none().px(14).text_size(11.5).text_color(t.dim).truncate().child(text);
    return v_flex().id("kb-waiting").size_full().bg(t.popover).text_size(12.5).text_color(t.foreground)
      .child(div().h(HEAD).flex_none().px(14).pt(11).font_semibold().child("Waiting for you"))
      .child(v_flex().id("kb-waiting-list").flex_1().min_h(0).overflow_y_scroll()
        .when(!g.length, (el) => el.child(line("Nothing in Review or Stuck.")))
        .children(g.flatMap(({ space, cards }) => [
          h_flex().id(`kb-waiting-${space.id}`).h(GROUP).flex_none().px(14).gap(6).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click(() => go(space, null))
            .child(div().text_size(11).font_semibold().text_color(t.muted).truncate().child(space.name))
            .when(!!space.machine, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(`on ${space.machine}`))),
          ...cards.map((c) => h_flex().id(`kb-waiting-${space.id}-${c.id}`).h(ROW).flex_none().px(14).gap(10).items_center().cursor_pointer()
            .hover((s) => s.bg(t.hover)).on_click(() => go(space, c.id))
            .child(icon(c.column, 14, colorOf(c.column)(t)))
            .child(v_flex().flex_1().min_w(0)
              .child(div().truncate().child(`#${c.id} ${c.title}`))
              .child(div().truncate().text_size(11).text_color(t.dim).child(c.note.split("\n")[0] || columnName(c.column))))),
        ]))
        .children(closed.map((b) => line(`${b.name} (closed space): ${b.count}`)))
        .children(offline.map((m) => line(`${machineName(m)} doesn't answer`))));
  }
}
