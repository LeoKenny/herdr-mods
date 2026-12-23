// The "Depends on" part of the open card: the cards it waits for, when each counts as finished, a
// search to add one, and which cards wait for this one. The rules are in board.js and in the command.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { COLUMNS, args, columnName, needsOf, canNeed, holdsUp, waitText, finishedFor } from "./board.js";
import { icon, iconButton, button, field } from "./ui.js";

const label = (t, text) => div().text_size(11).font_semibold().text_color(t.dim).child(text);
const small = (t, text, color = t.dim) => div().text_size(11).text_color(color).whitespace_normal().child(text);
const colorOf = (t, card) => COLUMNS.find((c) => c.id === card.column).color(t);

// A card's number and title; a click opens it.
const link = (view, t, card, where) => h_flex().id(`kb-${where}-${card.id}`).flex_1().min_w(0).h(26).px(6).gap(7).items_center().rounded(6).cursor_pointer()
  .hover((s) => s.bg(t.hover)).tooltip(`${card.title} (${columnName(card.column)})`).on_click((_e, cx) => view.openCard(card.id, cx))
  .child(icon(card.column, 12, colorOf(t, card)))
  .child(div().flex_none().text_size(11).text_color(t.dim).child(`#${card.id}`))
  .child(div().flex_1().min_w(0).truncate().child(card.title));

export function needsPart(view, t, card) {
  const cards = view.board.cards, needs = needsOf(cards, card), after = holdsUp(cards, card), done = card.column === "done";
  if (done && !needs.length) return [];
  const setWhen = (other, when) => (cx) => view.change(args.need(card.id, other.id, when), cx,
    (c) => ({ ...c, needs: c.needs.map((n) => (n.id === other.id ? { ...n, when } : n)) }), card.id);
  const row = ({ need, other }) => v_flex().flex_none()
    .child(h_flex().gap(4).items_center()
      .child(link(view, t, other, "need"))
      .when(finishedFor(other, need), (el) => el.child(icon("check", 12, t.ansi2)))
      .children(done ? [] : ["done", "review"].map((when) => button(t, { id: `kb-need-${when}-${other.id}`, label: when === "done" ? "Done" : "Review",
        color: t.accent, on: need.when === when, run: setWhen(other, when) })))
      .children(done ? [] : [iconButton(t, { id: `kb-need-rm-${other.id}`, name: "close", size: 11, tip: "Don't wait for this card",
        run: (cx) => view.change(args.dropNeed(card.id, other.id), cx, (c) => ({ ...c, needs: c.needs.filter((n) => n.id !== other.id) }), card.id) })]))
    .when(!!need.back, (el) => el.child(div().pl(25).child(small(t, "Sent back. This card is told when it is finished again.", t.working))));
  return [v_flex().flex_none().gap(6)
    .child(h_flex().h(24).gap(8).items_center().child(label(t, "DEPENDS ON")).child(div().flex_1())
      .when(!done, (el) => el.child(button(t, { id: "kb-need-add", label: view.needing ? "Close" : "Add", name: view.needing ? null : "plus", run: (cx) => view.searchNeeds(!view.needing, cx) }))))
    .children(needs.map(row))
    .when(needs.length > 0 && !done, (el) => el.child(small(t, "Its work can start once these are in Done, or already in Review.")))
    .children(view.needing ? [search(view, t, card)] : [])
    .children(card.queued ? [h_flex().gap(8).items_center().child(icon("wait", 13, t.working))
      .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.working).child(waitText(cards, card, view.space?.folder)))
      .when(!card.queued.starting, (el) => el.child(button(t, { id: "kb-need-now", label: "Start now", name: "executing", run: (cx) => view.startNow(card.id, cx) })))] : [])
    .children(after.length ? [v_flex().gap(1).pt(4).child(label(t, "WAITING FOR THIS CARD")).children(after.map((c) => h_flex().child(link(view, t, c, "after"))))] : [])];
}

// The cards it can wait for: not itself, not one that already waits for it, however far.
function search(view, t, card) {
  const found = canNeed(view.board.cards, card, view.needSearch.value());
  return v_flex().flex_none().gap(4)
    .child(field(t).h(32).border_color(t.accent).child(icon("search", 13, t.dim)).child(Input.new(view.needSearch).flex_1().h_full().ml(6)))
    .child(v_flex().id("kb-need-found").max_h(220).overflow_y_scroll()
      .when(!found.length, (el) => el.child(small(t, "No card that this one can wait for.")))
      .children(found.map((c) => h_flex().id(`kb-need-pick-${c.id}`).flex_none().h(28).px(6).gap(7).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => view.addNeed(card.id, c.id, cx))
        .child(icon(c.column, 12, colorOf(t, c))).child(div().flex_none().text_size(11).text_color(t.dim).child(`#${c.id}`))
        .child(div().flex_1().min_w(0).truncate().child(c.title)))));
}
