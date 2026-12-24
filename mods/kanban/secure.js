// The "Secure" part of the open card: the switch, the folders that are copied besides the project, and what the
// session changed in the copies. The copies, the container and Accept are the command's (services/kanban/secure).

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { run, window } from "herdr";
import { args, folderName, localId } from "./board.js";
import { icon, iconButton, button, field } from "./ui.js";

const label = (t, text) => div().text_size(11).font_semibold().text_color(t.dim).child(text);
const small = (t, text) => div().text_size(11).text_color(t.dim).whitespace_normal().child(text);

// Whether the switch is offered: containers on copies are for Linux and WSL. Another machine answers for itself.
export const offered = (space, platform) => !!space?.machine || platform === "linux";

// The switch and the folders stay as they are once the work on the copies has begun; the command decides that.
const open = (card) => ["ideas", "tasks", "stuck"].includes(card.column);

export function securePart(view, t, card) {
  if (!card.secure && (!offered(view.space, window()?.platform) || !open(card))) return [];
  const row = h_flex().h(24).gap(8).items_center().child(label(t, "SECURE"))
    .child(button(t, { id: "kb-secure", label: card.secure ? "On" : "Off", name: "shield", color: t.ansi2, on: !!card.secure,
      tip: "On: its sessions run in Docker, on copies of its folders. Your files change only when you accept the card.",
      run: (cx) => view.change(args.secure(card.id, !card.secure), cx, (c) => ({ ...c, secure: !card.secure }), card.id) }));
  if (!card.secure) return [row.flex_none()];
  const extra = card.folders ?? [];
  return [v_flex().flex_none().gap(6).child(row)
    .child(small(t, `Its sessions work on copies of ${card.project ? folderName(card.project) : "the space's folder"}${extra.length ? " and the folders below" : ""}. Accept brings the changes back.`))
    .children(extra.map((f) => h_flex().h(24).gap(6).items_center().child(icon("folder", 13, t.dim))
      .child(div().id(`kb-extra-${f}`).flex_1().min_w(0).truncate().tooltip(f).child(folderName(f)))
      .when(open(card), (el) => el.child(iconButton(t, { id: `kb-extra-rm-${f}`, name: "close", size: 11, tip: "Don't copy this folder",
        run: (cx) => view.change(args.dropFolder(card.id, f), cx, (c) => ({ ...c, folders: c.folders.filter((x) => x !== f) }), card.id) })))))
    .children(view.editing("folder") ? [pickFolder(view, t, card, extra)] : [])
    .child(h_flex().gap(8).flex_wrap()
      .when(open(card) && !view.editing("folder"), (el) => el.child(button(t, { id: "kb-extra-add", label: "Copy another folder", name: "plus", run: (cx) => view.startEdit("folder", "", cx) })))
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
