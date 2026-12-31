// Small pieces the board and the details panel share.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

export const icon = (name, size, color) => svg(`mods/kanban/icons/${name}.svg`).size(size).flex_none().text_color(color);

// The title of a part, and a line of explanation.
export const label = (t, text) => div().text_size(11).font_semibold().text_color(t.dim).child(text);
export const small = (t, text, color = t.dim) => div().text_size(11).text_color(color).whitespace_normal().child(text);

// A theme color made transparent; `alpha` is two hex digits.
export const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color) ? color + alpha : color);

// A press on a control must not start dragging the card it is on, nor open that card.
const press = (el, run) =>
  el.on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => { cx.stop_propagation(); run(cx, e); });

export function button(t, { id, label, name, color = t.muted, solid = false, on = false, tip, run }) {
  return press(
    h_flex().id(id).h(26).px(9).gap(6).flex_none().items_center().rounded(7).border_1().cursor_pointer().text_size(12)
      .border_color(solid ? t.solid : on ? color : t.border)
      .bg(solid ? t.solid : on ? tint(color, "22") : t.surface)
      .text_color(solid ? t.solid_foreground : on ? color : t.foreground)
      .hover((s) => (solid ? s.opacity(0.88) : s.bg(on ? tint(color, "33") : t.hover)))
      .when(!!name, (el) => el.child(icon(name, 13, solid ? t.solid_foreground : color)))
      .when(!!tip, (el) => el.tooltip(tip))
      .when(!!label, (el) => el.child(label)),
    run,
  );
}

export function iconButton(t, { id, name, tip, size = 14, color = t.dim, run }) {
  return press(
    h_flex().id(id).size(24).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).tooltip(tip)
      .child(icon(name, size, color)),
    run,
  );
}

// A box over the board, which can't be used meanwhile.
export const dialog = (t, id, width, children) =>
  v_flex().id(`${id}-back`).absolute().inset_0().p(20).items_center().justify_center().bg("#00000088")
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_move((_e, cx) => cx.stop_propagation())
    .child(v_flex().id(id).w(width).max_w("100%").max_h("100%").overflow_y_scroll().p(18).gap(14).rounded(12).border_1().border_color(t.border)
      .bg(t.popover).shadow_lg().children(children));

export const bar = (t, { done, total }, color) =>
  div().h(4).flex_1().rounded(2).bg(t.border).overflow_hidden()
    .child(div().h(4).rounded(2).bg(color).w(`${total ? Math.round((done / total) * 100) : 0}%`));

export const field = (t) => h_flex().px(9).items_center().rounded(7).border_1().border_color(t.input).bg(t.background);

// A check box. A blocked one can't be ticked.
export const tick = (t, on, blocked) => h_flex().size(17).flex_none().items_center().justify_center().rounded(5).border_1()
  .border_color(blocked ? t.border : on ? t.working : t.input)
  .when(on && !blocked, (el) => el.bg(tint(t.working, "33")).child(icon("check", 12, t.working)));
