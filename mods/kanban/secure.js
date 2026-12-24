// Secure cards on the board: the switch on the tile and in the open card, the folders that are copied besides the project, and what the
// session changed in the copies. The copies, the container and Accept are the command's (services/kanban/secure).

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { run, window } from "herdr";
import { args, canSecure, folderName, localId } from "./board.js";
import { icon, iconButton, button, field } from "./ui.js";

const label = (t, text) => div().text_size(11).font_semibold().text_color(t.dim).child(text);
const small = (t, text) => div().text_size(11).text_color(t.dim).whitespace_normal().child(text);

// Whether the switch is offered: containers on copies are for Linux and WSL. Another machine answers for itself.
export const offered = (space, platform) => !!space?.machine || platform === "linux";

const TIP = "Its sessions run in Docker, on copies of its folders. Your files change only when you accept the card.";
const flip = (view, card) => (cx) => view.change(args.secure(card.id, !card.secure), cx, (c) => ({ ...c, secure: !card.secure }), card.id);
const shown = (view, card) => canSecure(card) && (!!card.secure || offered(view.space, window()?.platform));

// The shield on a card's tile: the switch, or only the sign of a secure card once it can't change.
export function secureMark(view, t, card) {
  if (shown(view, card)) {
    return [iconButton(t, { id: `kb-secure-${card.id}`, name: "shield", size: 13, color: card.secure ? t.ansi2 : t.dim,
      tip: card.secure ? `Secure: on. ${TIP} Click to turn it off` : `Make it secure. ${TIP}`, run: flip(view, card) })];
  }
  return card.secure ? [icon("shield", 13, t.ansi2)] : [];
}

// The same switch with its name, beside "Just do it" in the open card.
export const secureButton = (view, t, card) => (shown(view, card) ? [button(t, { id: "kb-secure", label: card.secure ? "Secure: on" : "Secure", name: "shield",
  color: t.ansi2, on: !!card.secure, tip: TIP, run: flip(view, card) })] : []);

export function securePart(view, t, card) {
  if (!card.secure) return [];
  const extra = card.folders ?? [];
  return [v_flex().flex_none().gap(6).child(label(t, "SECURE"))
    .child(small(t, `Its sessions work on copies of ${card.project ? folderName(card.project) : "the space's folder"}${extra.length ? " and the folders below" : ""}. Accept brings the changes back.`))
    .children(extra.map((f) => h_flex().h(24).gap(6).items_center().child(icon("folder", 13, t.dim))
      .child(div().id(`kb-extra-${f}`).flex_1().min_w(0).truncate().tooltip(f).child(folderName(f)))
      .when(canSecure(card), (el) => el.child(iconButton(t, { id: `kb-extra-rm-${f}`, name: "close", size: 11, tip: "Don't copy this folder",
        run: (cx) => view.change(args.dropFolder(card.id, f), cx, (c) => ({ ...c, folders: c.folders.filter((x) => x !== f) }), card.id) })))))
    .children(view.editing("folder") ? [pickFolder(view, t, card, extra)] : [])
    .child(h_flex().gap(8).flex_wrap()
      .when(canSecure(card) && !view.editing("folder"), (el) => el.child(button(t, { id: "kb-extra-add", label: "Copy another folder", name: "plus", run: (cx) => view.startEdit("folder", "", cx) })))
      .when(!!card.copies, (el) => el.child(button(t, { id: "kb-changes", label: "Show changes", name: "review", run: () => showChanges(view.space, card) }))))
    .when(!!card.copies, (el) => el.child(small(t, `Copies: ${view.shortPath(card.copies)}/copies`)))];
}

function pickFolder(view, t, card, extra) {
  const folders = view.folders().filter((f) => f !== card.project && !extra.includes(f));
  return v_flex().gap(4)
    .child(field(t).h(32).border_color(t.accent).child(Input.new(view.edit.state).flex_1().h_full()))
    .children(folders.map((f) => h_flex().id(`kb-extra-pick-${f}`).h(28).px(8).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { view.edit.state.set_value(f); view.finishEdit(cx); })
      .child(icon("folder", 13, t.dim)).child(div().flex_none().child(folderName(f)))
      .child(div().flex_1().truncate().text_size(11).text_color(t.dim).child(view.shortPath(f)))));
}

// Opens the changes in a tab, where they can be read page by page.
export function showChanges(space, card) {
  run("tab.new", { space: space.id, name: `#${card.id} changes`, focus: true,
    argv: ["sh", "-c", 'unset CLAUDECODE; exec "$HOME/.local/bin/kanban" board "--space=$1" changes "$2" --page', "kanban", localId(space), String(card.id)] });
}
