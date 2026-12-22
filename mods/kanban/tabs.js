// The board's tab in a space: finding it, opening it, keeping it first, and going back from it.

import { spaces, panes, machines, run, notify } from "herdr";
import { backTo } from "./board.js";

export const activeSpace = () => spaces().find((s) => s.active) ?? null;
export const activeTab = (space) => space.tabs.find((tab) => tab.active)?.id ?? null;
export const boardPane = (space) => panes().find((p) => p.mod === "kanban" && space.tabs.some((tab) => tab.id === p.tab)) ?? null;

export const cameFrom = new Map(); // space id -> the tab shown before its board
export const wanted = new Map();   // space id -> the card its board should open

// Goes to a space's board, opening its tab the first time.
export function showBoard(space, card = null) {
  if (card != null) wanted.set(space.id, { card, until: Date.now() + 10_000 });
  const pane = boardPane(space);
  if (!space.active) run("space.select", { id: space.id });
  if (!pane) return run("tab.new", { space: space.id, name: "Kanban", mod: "kanban", props: { space: space.id } });
  run("tab.select", { id: pane.tab });
  run("pane.focus", { pane: pane.pane });
}

// Herdr shows the new order a moment after it is asked for, and refuses it while the space's machine
// doesn't answer: the same order isn't moved again before this.
const MOVE_AGAIN = 5_000;
const moved = new Map(); // space id -> { order, at }: the order its board was last moved in

// The board is the first tab of its space, also after another one is moved before it. A board that
// wasn't shown since Herdr started doesn't run, so the count in the sidebar calls this for every space.
export function keepFirst(list) {
  for (const space of list) {
    const tab = boardPane(space)?.tab;
    if (!tab || space.tabs[0].id === tab) {
      moved.delete(space.id);
      continue;
    }
    if (space.machine && machines().find((m) => m.name === space.machine)?.layout !== "ready") continue;
    const order = space.tabs.map((x) => x.id).join(), last = moved.get(space.id);
    if (last?.order === order && Date.now() - last.at < MOVE_AGAIN) continue;
    moved.set(space.id, { order, at: Date.now() });
    run("tab.move", { id: tab, index: 1 });
  }
}

// What the key does: to the board of the space on screen, or back from it.
export function toggleBoard() {
  const space = activeSpace();
  if (!space) return notify({ title: "Kanban", body: "Open a space to see its board." });
  const tab = activeTab(space);
  if (boardPane(space)?.tab !== tab) {
    cameFrom.set(space.id, tab);
    return showBoard(space);
  }
  const back = backTo(space.tabs, tab, cameFrom.get(space.id));
  if (back) run("tab.select", { id: back });
}
