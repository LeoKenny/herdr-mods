// Spaces and agents in one block. Combined (the default): tabs for Spaces, with
// each space's tabs and agents under it, and Agents. With `combined: false` in the settings: the
// two lists one above the other, as two blocks of this mod would draw them.
import { v_flex, h_flex } from "gpui-base";
import { focused, theme, setAgentOrder } from "herdr";
import { Spaces } from "./spaces.js";
import { Agents } from "./agents.js";
import { Idle } from "./idle.js";
import { svg } from "gpui-kit";
import { TEXT, Badge, Rail } from "./ui.js";

const TABS = ["spaces", "agents"];

export class Lists {
  init(props, cx) {
    this.spaces = new Spaces();
    this.spaces.init(props, cx);
    this.agents = new Agents();
    this.agents.init(props, cx);
    // The idle agent manager: the Agents tab, and each space's Claude sessions.
    this.idle = new Idle();
    this.idle.init(props, cx);
    // Spaces folded in the Spaces tab: their tabs, agents and sessions hidden.
    try { this.folded = new Set(JSON.parse(localStorage.getItem("lists.folded") ?? "[]")); } catch { this.folded = new Set(); }
    const saved = localStorage.getItem("lists.tab");
    this.tab = TABS.includes(saved) ? saved : "spaces";
  }

  pick(tab, cx) {
    this.tab = tab;
    localStorage.setItem("lists.tab", tab);
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const collapsed = this.spaces.collapsed();
    const root = v_flex()
      .id("better-sidebar-lists")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(TEXT.body)
      .on_size_change((size, cx) => this.spaces.resized(size, cx));
    this.spaces.under = null;
    this.spaces.quiet = null;
    this.spaces.above = null;
    this.spaces.below = null;
    this.spaces.fold = null;
    this.agents.actions = null;
    // The rail has no room for tabs: both lists, as numbers.
    if (!this.spaces.settings.combined || collapsed)
      return root
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .child(this.spaces.header(t, collapsed))
            .child(this.spaces.body(t, collapsed)),
        )
        .child(v_flex().flex_1().min_h(0).child(this.idle.render(cx)));

    const view = this.agents.readView();
    root.child(this.tabBar(t, view));
    if (this.tab !== "spaces") return root.child(this.idle.render(cx, { heading: false }));

    // Spaces, each with its tabs and agents beneath in tab order, so rows don't move as
    // their state changes; next-agent keys follow that order.
    const nested = { ...view, sort: { id: "grouped" }, byPriority: false, nested: true };
    const order = [];
    // The agents as they are listed: a kept sub-agent is under its parent, so
    // it is not drawn again under its space.
    const all = view.model;
    const pinned = view.groups.find((g) => g.id === "pinned");
    const pinList = pinned?.members.map((a) => a.address) ?? [];
    order.push(...pinList);
    const pins = new Set(pinList);
    const hasAgentTab = new Set(all.map((a) => a.tab));
    // A sub-agent drawn under its parent isn't in the model: its tab is still an
    // agent's tab, and shows nothing of its own.
    const subAgents = new Set([...(view.childrenByParent?.values() ?? [])].flat().map((k) => k.address));
    for (const a of view.every ?? []) if (subAgents.has(a.address)) hasAgentTab.add(a.tab);
    const agentsByTab = new Map();
    const focusedSpaces = new Set();
    for (const a of all) {
      if (a.focused) focusedSpaces.add(a.space);
      if (pins.has(a.address)) continue;
      let list = agentsByTab.get(a.tab);
      if (!list) agentsByTab.set(a.tab, (list = []));
      list.push(a);
    }
    this.spaces.above = () => (pinned ? this.agents.groupRows(pinned, 0, view, t) : []);
    const nest = (lines, row) => h_flex().children(lines.map((l) => Rail(l))).child(row.flex_1().min_w(0));
    // A space's agents hang from its line; a main space's worktrees come after them,
    // so its line carries on, and a worktree's own agents sit one step further in.
    // Every tab shows: a tab with agents as its agents, any other as itself.
    const shownTab = "shownTab" in view ? view.shownTab : focused()?.tab;
    // Then its Claude sessions that aren't running: interrupted ones, and a folded Closed row.
    const now = Date.now();
    const placed = this.idle.placeOffline(false, false, view.sp);
    this.spaces.under = ({ w, tree, kids }) => {
      const items = w.tabs.flatMap((tab) =>
        hasAgentTab.has(tab.id)
          ? (agentsByTab.get(tab.id) ?? []).map((a) => ({ a }))
          : tab.settled ? [] : [{ tab }],
      );
      items.push(...this.idle.spaceItems(t, w.id, placed, now).map((x) => ({ off: x.row, sub: x.sub })));
      for (const x of items) if (x.a) order.push(x.a.address);
      // Folded, its agents keep their place in the next-agent order.
      if (this.folded.has(w.id)) return [];
      const before = tree ? [tree.startsWith("└") ? "" : "│"] : [];
      // A closed session hangs from the Closed row, so it isn't a branch of the space's line.
      const lastTop = items.findLastIndex((x) => !x.sub);
      return items.flatMap((x, i) => {
        const last = i === lastTop && !kids;
        if (x.sub) return [nest([...before, kids ? "│" : "", i === items.length - 1 ? "└" : "├"], x.off)];
        if (x.off) return [nest([...before, last ? "└" : "├"], x.off)];
        const [row, ...subs] = x.a
          ? this.agents.agentWithSubs(x.a, i, nested, t)
          : [this.agents.tabRow(w, x.tab, x.tab.id === shownTab, t, view)];
        return [nest([...before, last ? "└" : "├"], row), ...subs.map((s) => nest([...before, last ? "" : "│"], s))];
      });
    };
    // One row lit: a space whose focused agent or tab shows beneath it leaves it to that row.
    this.spaces.below = () => this.idle.offlineRows(t, placed, now, false);
    // A running Claude agent beneath a space can be closed or deleted, as on the Agents tab.
    this.agents.actions = (a, hovered) => (hovered || this.idle.liveArmed(a)) && this.idle.canDelete(a) ? this.idle.liveActions(t, a) : null;
    // A folded space keeps its own light: what would take it is hidden.
    this.spaces.quiet = (w) =>
      !this.folded.has(w.id) &&
      (focusedSpaces.has(w.id) || w.tabs.some((tab) => tab.id === shownTab && !hasAgentTab.has(tab.id)));
    // How many rows a space has beneath it: its tabs (as their agents) and its sessions.
    const beneath = (w) => {
      const tabs = w.tabs.reduce((n, tab) => n + (hasAgentTab.has(tab.id) ? (agentsByTab.get(tab.id) ?? []).length : tab.settled ? 0 : 1), 0);
      const g = placed.bySpace.get(w.id);
      return tabs + (g ? g.ints.length + g.closed.length : 0);
    };
    this.spaces.fold = (w, t) => {
      const n = beneath(w);
      if (!n) return null;
      return this.foldButton(w.id, this.folded.has(w.id), n, t);
    };
    // Spaces Herdr no longer lists, kept for their sessions, come after its own.
    const frame = this.spaces.createFrame({ sp: [...view.sp, ...this.idle.keptSpaces(placed)], ps: view.allPanes });
    const body = this.spaces.body(t, false, frame);
    setAgentOrder(order);
    return root.child(body);
  }

  // The chevron at the right of a space's row; folded, it says how many rows it hides.
  // It takes the press, so the row neither selects nor starts a drag.
  foldButton(id, folded, n, t) {
    return h_flex()
      .id(`space-fold-${id}`)
      .flex_none()
      .h(18)
      .px(3)
      .gap(3)
      .items_center()
      .rounded(4)
      .text_size(TEXT.caption)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(folded ? "Show its tabs and sessions" : "Hide its tabs and sessions")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        folded ? this.folded.delete(id) : this.folded.add(id);
        localStorage.setItem("lists.folded", JSON.stringify([...this.folded]));
        cx.notify();
      })
      .when(folded, (el) => el.child(String(n)))
      .child(svg(`mods/better-sidebar/icons/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none());
  }

  // Tabs side by side from the left, the picked one filled.
  tabBar(t, view) {
    const tab = (id, label, count) =>
      h_flex()
        .id(`lists-tab-${id}`)
        .px(10)
        .h(24)
        .gap(5)
        .justify_center()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .text_size(TEXT.label)
        .font_medium()
        .text_color(this.tab === id ? t.foreground : t.dim)
        .when(this.tab === id, (el) => el.bg(t.selected))
        .when(this.tab !== id, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => this.pick(id, cx))
        .child(label)
        // The count badge the group headers use.
        .when(count !== null, (el) => el.child(Badge(count)));
    return h_flex()
      .px(8)
      .pt(6)
      .pb(6)
      .mb(4)
      .border_b(1)
      .border_color(t.border)
      .flex_none()
      .gap(6)
      .items_center()
      .child(
        h_flex()
          .flex_1()
          .gap(2)
          .child(tab("spaces", "Spaces", null))
          .child(tab("agents", "Agents", view.count)),
      )
      .child(this.tab === "spaces" ? this.spaces.headerButtons() : this.idle.sortButton(t));
  }
}
