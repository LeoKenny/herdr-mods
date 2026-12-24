// What is asked around a card's session: its model and settings, who does the work, and which running
// session to link.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents } from "herdr";
import { SETUP, STATES, optionsOf, setupText, folderName, address, worktreeName, branchOf, linksOf, workedBefore, mergesElsewhere, misplaced } from "./board.js";
import { setupOf, saveSetup, setupFor, workSetup } from "./session.js";
import { icon, button, dialog, tint } from "./ui.js";

const small = (t, text) => div().text_size(11).text_color(t.dim).whitespace_normal().child(text);

// The choices of one setup, `plan`, `work`, `quick` or `agent`. A choice is saved at once and stays for the next time.
export function setupPicker(t, kind) {
  const setup = setupOf(kind);
  return v_flex().flex_none().gap(8).children(SETUP.map((part) => ({ ...part, options: optionsOf(kind, part) })).map(({ key, name, options }) =>
    h_flex().gap(10).items_start()
      .child(div().w(82).flex_none().pt(5).text_size(12).text_color(t.muted).child(name))
      .child(h_flex().flex_1().min_w(0).flex_wrap().gap(5).children(options.map(([value, label]) => button(t, {
        id: `kb-setup-${kind}-${key}-${value || "default"}`, label, color: t.accent, on: setup[key] === value,
        run: (cx) => { saveSetup(kind, { ...setup, [key]: value }); cx.notify(); },
      }))))));
}

export function setupDialog(view, t) {
  const part = (kind, title, text) => v_flex().gap(10)
    .child(v_flex().gap(2).child(div().font_semibold().child(title)).child(small(t, text)))
    .child(setupPicker(t, kind));
  return dialog(t, "kb-setup", 560, [
    div().text_size(15).font_semibold().child("Claude sessions"),
    part("plan", "Planning", "Plan with Claude, on cards in Ideas and Tasks."),
    div().h(1).flex_none().bg(t.border),
    part("work", "Work", "Moving a card to Executing. By task: the model and effort that are written on the card."),
    div().h(1).flex_none().bg(t.border),
    part("quick", "Just do it", "The first session, which looks into the idea. The one that does the work starts as set for Work, with the permissions chosen here."),
    div().h(1).flex_none().bg(t.border),
    part("agent", "Kanban agent", "The chat beside the board."),
    h_flex().gap(12).items_center()
      .child(div().flex_1().min_w(0).child(small(t, "Used by sessions started or resumed from now on. Default is what your Claude settings say.")))
      .child(button(t, { id: "kb-setup-close", label: "Close", solid: true, run: (cx) => view.closeDialog(cx) })),
  ]);
}

// "Opus · High": what a session of this card starts with now; a click opens the settings.
export const setupChip = (view, t, card) => button(t, {
  id: "kb-setup-chip", label: setupText(setupFor(card)), name: "sliders", run: (cx) => view.openSetup(cx),
});

// The agents running in the board's space. One that has another unfinished card is asked about once.
// `kind` "helper": beside the main session, so none of the card's sessions is offered.
export function runningList(view, t, card, pick, kind = "link") {
  const has = (c, a) => linksOf(c).some((s) => s.terminal && address(view.space, s.terminal) === a.address);
  const own = kind === "helper" ? card : { session: card.session };
  const kanban = view.board.agent?.terminal && address(view.space, view.board.agent.terminal); // it can't have a card
  const list = agents().filter((a) => a.space === view.space.id && a.address !== kanban && !has(own, a));
  if (!list.length) return small(t, "No other agent is running in this space.");
  const holder = (a) => view.board.cards.find((c) => c.id !== card.id && c.column !== "done" && has(c, a));
  return v_flex().id("kb-running").gap(1).max_h(220).overflow_y_scroll().children(list.map((a) => {
    const other = holder(a), asked = other && view.taking === a.address, { text, color } = STATES[a.status];
    return h_flex().id(`kb-running-${a.address}`).flex_none().min_h(32).px(8).py(4).gap(8).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).when(!!asked, (el) => el.bg(tint(t.working, "18")))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (other && !asked) { view.taking = a.address; return cx.notify(); }
        view.taking = null;
        pick({ kind, agent: a, take: !!other }, cx);
      })
      .child(icon("chat", 13, color(t)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().child(a.title && a.title !== a.address ? a.title : a.tab_name))
        .child(div().truncate().text_size(11).text_color(asked ? t.working : t.dim)
          .child(asked ? `Click again to take it from #${other.id}` : other ? `Has card #${other.id} ${other.title}` : `Tab ${a.tab_name}`)))
      .child(div().flex_none().text_size(11).text_color(color(t)).child(text));
  }));
}

// Who does the work of a card that enters Executing. Shown only when there is something to choose.
export function startDialog(view, t) {
  const ask = view.ask, card = view.card(ask.id);
  if (!card) return div();
  const state = view.sessionState(card), session = card.session;
  const start = (how, cx) => view.startWork(how, cx);
  const row = ({ id, name, title, text, label = "Start", solid, run, more }) =>
    v_flex().flex_none().p(12).gap(12).rounded(9).border_1().border_color(solid ? t.accent : t.border)
      .child(h_flex().gap(10).items_center().child(icon(name, 16, solid ? t.accent : t.muted))
        .child(v_flex().flex_1().min_w(0).child(div().child(title)).child(small(t, text)))
        .child(button(t, { id, label, solid, run })))
      .children(more ? [more] : []);
  const rows = [];
  const own = session && !mergesElsewhere(card) && !misplaced(card) && (state === "closed" ? session.id : !session.look || state === "blocked");
  // A session that only planned the card leaves the work to a new one; one that worked on it goes on.
  const goOn = own && workedBefore(card);
  let ownRow = null;
  if (own && state === "blocked") {
    ownRow = row({ id: "kb-start-answer", name: "chat", title: "Its session is waiting for an answer", text: "Answer it first, then start the card.", label: "Go to it",
      run: (cx) => { view.closeDialog(cx); view.goToSession(session); } });
  } else if (own) {
    ownRow = row({ id: "kb-start-own", name: "chat", title: "Go on in its session", solid: goOn,
      text: state === "closed" ? `Resumed with the work settings: ${setupText(workSetup(card))}`
        : `It knows what you discussed. It keeps its settings${session.setup ? `: ${session.setup}` : ""}.`,
      run: (cx) => start({ kind: "own" }, cx) });
  }
  const newRow = row({ id: "kb-start-new", name: "executing", title: "New session", solid: !goOn, text: `${own ? "Starts fresh and reads the card" : "Reads the card and starts"}, with ${setupText(workSetup(card))}.${card.secure ? " It runs in Docker, on copies of the card's folders, with Auto permissions." : ""}${card.merging ? " It merges the accepted work, in the project folder." : ""}`,
    run: (cx) => start({ kind: "new" }, cx), more: setupPicker(t, "work") });
  rows.push(...(goOn ? [ownRow, newRow] : [newRow, ownRow]).filter(Boolean));
  if (!card.secure) rows.push(row({ id: "kb-start-link", name: "link", title: "A session that is running", text: "It is told to do this card.", label: ask.list ? "Hide" : "Choose",
    run: (cx) => { ask.list = !ask.list; view.taking = null; cx.notify(); }, more: ask.list ? runningList(view, t, card, start) : null }));
  const busy = ask.busy;
  return dialog(t, "kb-start", 560, [
    v_flex().gap(2).child(div().text_size(15).font_semibold().child("Start the work"))
      .child(div().text_color(t.muted).truncate().child(`#${card.id} ${card.title}`)),
    ...(busy ? [v_flex().flex_none().p(10).gap(8).rounded(8).border_1().border_color(tint(t.working, "66")).bg(tint(t.working, "12"))
      .child(div().whitespace_normal().child(`#${busy.id} ${busy.title} is being worked on in the same folder, ${folderName(card.project)}.`))
      .when(ask.repo && !card.merging, (el) => el.child(small(t, "A new session gets a git worktree of its own.")))
      .when(ask.repo && !card.merging && (!!own || ask.list), (el) => el.child(h_flex().id("kb-start-worktree").gap(9).items_center().cursor_pointer()
        .on_click((_e, cx) => { ask.worktree = !ask.worktree; cx.notify(); })
        .child(h_flex().size(17).flex_none().items_center().justify_center().rounded(5).border_1().border_color(ask.worktree ? t.working : t.input)
          .when(ask.worktree, (el) => el.bg(tint(t.working, "33")).child(icon("check", 12, t.working))))
        .child(div().child("Another session makes one, too"))
        .child(small(t, `branch ${branchOf(worktreeName(card, view.space))}`))))] : []),
    ...rows,
    h_flex().gap(8).items_center()
      .when(!ask.moved, (el) => el.child(button(t, { id: "kb-start-none", label: "Just move it, I'll do it myself", run: (cx) => start(null, cx) })))
      .child(div().flex_1())
      .child(button(t, { id: "kb-start-cancel", label: "Cancel", run: (cx) => view.closeDialog(cx) })),
  ]);
}
