// The panel beside the board: everything about one card, edited in place.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea, TextView } from "gpui-base";
import { terminals, panes } from "herdr";
import { quickAllowed, COLUMNS, STATES, SETUP, BY_TASK, setupText, stateOn, columnName, progress, folderName, ago, canPlan, address, branchOf, args, workLine, fromLine, hasSessions, canDeleteSessions, helperTree, pastSessions, keyOf } from "./board.js";
import { needsPart } from "./needs.js";
import { issuePart } from "./github.js";
import { securePart, secureButton } from "./secure.js";
import { setupChip, runningList } from "./start.js";
import { imagesPart } from "./images.js";
import { setupOf } from "./session.js";
import { icon, iconButton, button, bar, field, tint } from "./ui.js";

const label = (t, text) => div().text_size(11).font_semibold().text_color(t.dim).child(text);

// A colored box: why it is stuck, what is missing, what was done.
const box = (t, color, title, id, text) =>
  v_flex().flex_none().p(10).gap(4).rounded(8).border_1().border_color(tint(color, "66")).bg(tint(color, "12"))
    .child(div().text_size(11).font_semibold().text_color(color).child(title))
    .child(TextView.markdown(id, text).selectable(true).raw_html(false));

export function detail(view, t, card, width) {
  const color = COLUMNS.find((c) => c.id === card.column).color(t);
  return v_flex().id("kb-detail").w(width).flex_none().h_full().min_h(0).border_l_1().border_color(t.border).bg(t.surface)
    .on_drop(({ paths }, cx) => view.dropImages(card.id, paths, cx))
    .child(
      h_flex().flex_none().h(44).pl(16).pr(10).gap(8).items_center().border_b_1().border_color(t.border)
        .child(div().font_semibold().text_color(t.dim).child(`#${card.id}`))
        .child(icon(card.column, 14, color))
        .child(div().flex_1().text_color(color).child(columnName(card.column)))
        .child(view.deleting
          ? button(t, { id: "kb-delete-yes", label: "Delete this card", name: "trash", color: t.blocked, on: true, run: (cx) => view.remove(card, cx) })
          : iconButton(t, { id: "kb-delete", name: "trash", tip: "Delete", run: (cx) => {
            if (hasSessions(card)) return view.openSessions(card, true, cx);
            view.deleting = true;
            cx.notify();
          } }))
        .child(iconButton(t, { id: "kb-detail-close", name: "close", tip: "Close (Esc)", run: (cx) => view.openCard(null, cx) })),
    )
    .child(
      v_flex().id("kb-detail-body").flex_1().min_h(0).overflow_y_scroll().p(16).gap(16)
        .child(title(view, t, card))
        .child(moves(view, t, card))
        .children(secureButton(view, t, card).map((b) => h_flex().flex_none().child(b)))
        .children(issuePart(view, t, card))
        .children(sessions(view, t, card))
        .when(canDeleteSessions(card, view.board.cards), (el) => el.child(button(t, { id: `kb-sessions-${card.id}`, label: "Delete sessions", name: "trash",
          run: (cx) => view.openSessions(card, false, cx) })))
        .when(!!card.unsure, (el) => el.child(box(t, t.blocked, "Not simple enough for \"Just do it\"", `kb-unsure-${card.id}`, card.unsure)))
        .when(!!card.stuck, (el) => el.child(box(t, t.blocked, "Why it is stuck", `kb-stuck-${card.id}`, card.stuck)))
        .when(!!card.feedback, (el) => el.child(box(t, t.working, "You sent it back", `kb-feedback-${card.id}`, card.feedback)))
        .when(!!card.merging, (el) => el.child(box(t, t.working, "Accepted, not merged yet", `kb-merging-${card.id}`, card.merging)))
        .when(!!card.result, (el) => el.child(box(t, t.ansi6, "Result", `kb-result-${card.id}`, card.result)))
        .when(!!card.redo, (el) => el.child(box(t, t.working, "Accepted, not brought back yet", `kb-redo-${card.id}`, card.redo)))
        .children(needsPart(view, t, card))
        .child(choice(view, t, card))
        .child(fullSetup(view, t, card))
        .child(project(view, t, card))
        .children(securePart(view, t, card))
        .when(!!fromLine(card), (el) => el.child(origin(t, card)))
        .when(!!card.work, (el) => el.child(git(t, card)))
        .child(description(view, t, card))
        .child(imagesPart(view, t, card))
        .child(steps(view, t, card, color))
        .child(history(t, card)),
    );
}

function title(view, t, card) {
  if (view.editing("title")) {
    return field(t).h(34).flex_none().border_color(t.accent).child(Input.new(view.edit.state).flex_1().h_full().text_size(15));
  }
  return div().id("kb-title").flex_none().text_size(17).font_semibold().whitespace_normal().cursor_text().rounded(6)
    .hover((s) => s.bg(t.hover)).tooltip("Click to rename")
    .on_click((_e, cx) => view.startEdit("title", card.title, cx))
    .child(card.title);
}

function moves(view, t, card) {
  const pills = h_flex().flex_none().flex_wrap().gap(6).children(COLUMNS.map((c) => button(t, {
    id: `kb-to-${c.id}`, label: c.name, name: c.id, color: c.color(t), on: c.id === card.column,
    run: (cx) => view.move(card.id, c.id, null, cx),
  })));
  if (card.column !== "review") return pills;
  return v_flex().flex_none().gap(8).child(h_flex().gap(8).children(view.verdict(t, card, "detail"))).child(pills);
}

// The Claude sessions of the card: the main one, the helpers, and one more to link (not in Done), and
// those it had before.
function sessions(view, t, card) {
  const helpers = helperTree(card);
  const past = pastSessions(card);
  const earlier = past.length ? [v_flex().flex_none().gap(4).child(label(t, "EARLIER"))
    .child(v_flex().id("kb-past").gap(1).max_h(200).overflow_y_scroll().children(past.map((s) => pastRow(view, t, card, s))))] : [];
  if (!card.session && !helpers.length) return [...session(view, t, card), ...earlier];
  return [
    ...session(view, t, card),
    ...(helpers.length ? [v_flex().flex_none().gap(4).child(label(t, "HELPERS"))
      .child(v_flex().id("kb-helpers").gap(1).max_h(260).overflow_y_scroll().children(helpers.map((h) => helper(view, t, card, h))))] : []),
    ...(card.session && !card.secure && card.column !== "done" ? [linkMore(view, t, card, "helper", "Link another session")] : []),
    ...earlier,
  ];
}

// The button that shows the running sessions, to link one.
const linkMore = (view, t, card, kind, text) => v_flex().flex_none().gap(8)
  .child(h_flex().child(button(t, { id: "kb-link", label: text, name: "link", on: view.linking,
    run: (cx) => { view.linking = !view.linking; view.taking = null; cx.notify(); } })))
  .when(view.linking, (el) => el.child(runningList(view, t, card, (how, cx) => { view.linking = false; view.give(card.id, how, cx); }, kind)));

// One session from before: what it did, when, its state, and the way back to it.
function pastRow(view, t, card, s) {
  const link = view.pastLink(card, s), state = view.linkState(link), { text, color } = STATES[state], key = keyOf(s);
  const what = { plan: "Planning", chat: "Chat in the issue" }[s.role] ?? "Work";
  // A secure card's ran in its container; a chat in an issue has read strangers, so it gets no tools here.
  const resume = !!s.id && !s.secure && !card.secure && s.role !== "chat";
  return h_flex().id(`kb-past-${key}`).flex_none().min_h(30).gap(6).items_center()
    .child(icon("chat", 12, color(t)))
    .child(div().flex_1().min_w(0).truncate().text_color(state === "closed" ? t.dim : t.foreground)
      .child(s.linked ? `${what}, ${ago(s.linked)}` : what))
    .child(div().flex_none().text_size(11).text_color(color(t)).child(text))
    .when(state !== "closed", (el) => el.child(button(t, { id: `kb-past-go-${key}`, label: "Go to it", run: () => view.goToSession(link) })))
    .when(state === "closed" && resume, (el) => el.child(button(t, { id: `kb-past-resume-${key}`, label: "Resume", run: (cx) => view.resumePast(card, s, cx) })));
}

// One helper: its name and state, the way to it, and what can be done with it.
function helper(view, t, card, { link, depth }) {
  const state = view.linkState(link), { text, color } = STATES[state], key = link.id || link.terminal;
  const at = link.terminal && address(view.space, link.terminal);
  const here = at && terminals().find((x) => x.address === at);
  const name = here?.name || here?.title || link.name || (link.cwd ? folderName(link.cwd) : "A session"); // as the command names it
  return h_flex().id(`kb-helper-${key}`).flex_none().min_h(30).pl(depth * 14).gap(6).items_center()
    .child(icon("chat", 12, color(t)))
    .child(div().id(`kb-helper-name-${key}`).flex_1().min_w(0).truncate().text_color(state === "closed" ? t.dim : t.foreground)
      .tooltip(link.parent ? `${name}: started by a session of this card` : `${name}: linked by hand`).child(name))
    .child(div().flex_none().text_size(11).text_color(color(t)).child(text))
    .when(state !== "closed" && !!at, (el) => el.child(button(t, { id: `kb-helper-go-${key}`, label: "Go to it", run: () => view.goToSession(link) })))
    .when(card.column !== "done", (el) => el.child(iconButton(t, { id: `kb-helper-main-${key}`, name: "main", size: 13, tip: "Make main: this session moves the card", run: (cx) => view.makeMain(card.id, link, cx) })))
    .child(iconButton(t, { id: `kb-helper-unlink-${key}`, name: "close", size: 12, tip: "Unlink this session. It keeps running.", run: (cx) => view.unlink(card.id, link, cx) }));
}

// The main session: a new one to plan the card or do it, the way to the one it has, or that one again.
function session(view, t, card) {
  const state = view.sessionState(card), planning = canPlan(card);
  const small = (text) => div().flex_1().min_w(0).whitespace_normal().text_size(11).text_color(t.dim).child(text);
  if (!state) {
    if (card.column === "done") return [];
    return [v_flex().flex_none().gap(8)
      .child(h_flex().flex_wrap().gap(8).items_center()
        .when(planning, (el) => el
          .child(button(t, { id: "kb-plan", label: "Plan with Claude", name: "chat", solid: true, run: (cx) => view.give(card.id, { kind: "new" }, cx) }))
          .child(setupChip(view, t, card))
          .when(card.column === "ideas" && quickAllowed(card, view.board.github?.links), (el) => el.child(quickButton(view, t, card))))
        .when(card.column === "executing" && !card.queued, (el) => el
          .child(button(t, { id: "kb-work", label: "Start with Claude", name: "executing", solid: true, run: (cx) => view.askToStart(card, {}, cx) })))
      )
      .when(planning, (el) => el.child(small(card.column === "ideas"
        ? !quickAllowed(card, view.board.github?.links) ? `Plan asks you questions and fills in this card, in a tab of this space. Just do it is off for issues by @${card.issue.author}: see GitHub, at the top right${card.secure ? "" : ". It also needs a secure card"}.`
        : "Plan asks you questions and fills in this card, in a tab of this space. Just do it: Claude looks into it and does it, or asks you here if a choice is yours."
        : "Asks you questions and fills in this card, in a tab of this space.")))
      .when(!card.secure, (el) => el.child(linkMore(view, t, card, "link", "Link a running session")))];
  }
  const { text, color } = stateOn(card, state), s = card.session;
  const branch = s?.terminal && panes().find((p) => p.terminal === address(view.space, s.terminal))?.branch;
  const facts = [s?.setup, s?.worktree ? `branch ${branch || branchOf(s.worktree)}` : null].filter(Boolean).join(", ");
  return [v_flex().flex_none().gap(4)
    .child(h_flex().gap(8).items_center().child(label(t, card.helpers?.length ? "MAIN SESSION" : "SESSION"))
      .child(icon("chat", 13, color(t))).child(div().text_color(color(t)).child(text)).child(div().flex_1())
      .when(state !== "closed" && !!s?.terminal, (el) => el.child(button(t, { id: "kb-session-go", label: "Go to it", run: () => view.goToSession(card.session) })))
      .when(state === "closed" && !!s.id, (el) => el.child(setupChip(view, t, card))
        .child(button(t, { id: "kb-session-resume", label: "Resume", run: (cx) => view.give(card.id, { kind: "own" }, cx) })))
      .when(state !== "starting" && state !== "held", (el) => el.child(iconButton(t, { id: "kb-session-unlink", name: "close", size: 12, tip: "Unlink this session. It keeps running.", run: (cx) => view.unlink(card.id, card.session, cx) }))))
    .when(state === "held", (el) => el.child(small("You are typing in it: the message goes in once you stop.")))
    .when(!!facts, (el) => el.child(small(facts)))
    .when(card.column === "ideas" && quickAllowed(card, view.board.github?.links) && !["working", "starting", "held", "blocked"].includes(state), (el) => el.child(h_flex().pt(4).child(quickButton(view, t, card))))];
}

const quickButton = (view, t, card) => button(t, { id: "kb-quick", label: "Just do it", name: "bolt", color: t.working,
  tip: "Claude looks into it and does it, up to Review. It asks only if a choice is yours.", run: (cx) => view.justDo(card.id, cx) });

// The model and the effort of the session that does the work, and why. A click shows the choices.
function choice(view, t, card) {
  const has = card.choice, parts = SETUP.filter((p) => p.key !== "mode"), work = setupOf("work");
  const small = (text) => div().text_size(11).text_color(t.dim).whitespace_normal().child(text);
  const fixed = parts.filter((p) => work[p.key] !== BY_TASK);
  const pick = (key, value) => (cx) => view.change(args.choose(card.id, key, value), cx, (c) => {
    const next = { model: null, effort: null, ...c.choice, why: null, [key]: value || null };
    return { ...c, choice: next.model || next.effort ? next : null };
  }, card.id);
  return v_flex().flex_none().gap(6)
    .child(h_flex().h(24).gap(8).items_center().child(label(t, "MODEL AND EFFORT"))
      .child(button(t, { id: "kb-choice", label: has ? setupText(has) : "Your Claude settings", name: "sliders", on: view.choosing, color: view.choosing ? t.accent : t.muted,
        run: (cx) => { view.choosing = !view.choosing; cx.notify(); } })))
    .when(!!has?.why, (el) => el.child(small(has.why)))
    .children(view.choosing ? parts.map(({ key, name, options }) => h_flex().gap(10).items_start()
      .child(div().w(52).flex_none().pt(5).text_size(12).text_color(t.muted).child(name))
      .child(h_flex().flex_1().min_w(0).flex_wrap().gap(5).children(options.map(([value, text]) => button(t, {
        id: `kb-choice-${key}-${value || "default"}`, label: text, color: t.accent, on: (has?.[key] ?? "") === value, run: pick(key, value) }))))) : [])
    .when(fixed.length > 0 && card.column !== "done", (el) => el.child(small(
      `Sessions > Work has a fixed ${fixed.map((p) => p.name.toLowerCase()).join(" and ")}, which is used instead.`)));
}

// Whether the card's sessions start with everything, or lean.
const fullSetup = (view, t, card) => h_flex().flex_none().h(24).gap(8).items_center().child(label(t, "FULL SETUP"))
  .child(button(t, { id: "kb-full", label: card.full ? "On" : "Off", color: t.accent, on: !!card.full,
    tip: "On: its sessions start with the built-in skills, connectors, artifacts and Chrome, which costs more. It counts when a session is started or resumed.",
    run: (cx) => view.change(args.full(card.id, !card.full), cx, (c) => ({ ...c, full: !card.full }), card.id) }));

function project(view, t, card) {
  const row = h_flex().gap(8).items_center().child(label(t, "PROJECT"));
  if (!view.editing("project")) {
    return row.flex_none().child(
      h_flex().id("kb-project").gap(6).px(6).h(24).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(card.project ?? "The folder this work is in")
        .on_click((_e, cx) => view.startEdit("project", card.project ?? "", cx))
        .child(icon("folder", 13, t.dim))
        .child(div().text_color(card.project ? t.foreground : t.dim).child(card.project ? folderName(card.project) : "Choose a folder")),
    );
  }
  const choice = (path, name) =>
    h_flex().id(`kb-folder-${path}`).h(28).px(8).gap(8).flex_none().items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { view.edit.state.set_value(path); view.finishEdit(cx); })
      .child(icon("folder", 13, t.dim)).child(div().flex_none().child(name))
      .child(div().flex_1().truncate().text_size(11).text_color(t.dim).child(view.shortPath(path)));
  return v_flex().flex_none().gap(6).child(row)
    .child(field(t).h(32).border_color(t.accent).child(Input.new(view.edit.state).flex_1().h_full()))
    .child(v_flex().gap(1)
      .children(view.folders().filter((f) => f !== card.project).map((f) => choice(f, folderName(f))))
      .when(!!card.project, (el) => el.child(choice("", "No project"))));
}

// The card and the session an idea was filed from; the tooltip has the session's whole id.
function origin(t, card) {
  const line = div().id("kb-from").flex_none().whitespace_normal().text_size(11).text_color(t.dim).child(fromLine(card));
  return card.fromSession ? line.tooltip(`Filed from the Claude session ${card.fromSession}`) : line;
}

// The git work the session wrote on the card: its branch, the branch it merges into, its worktree.
function git(t, card) {
  const work = card.work;
  return v_flex().flex_none().gap(6)
    .child(label(t, "GIT"))
    .child(div().whitespace_normal().text_color(t.foreground).child(workLine(work)))
    .when(!!work.worktree, (el) => el.child(div().whitespace_normal().text_size(11).text_color(t.dim).child(`worktree ${work.worktree}`)));
}

function description(view, t, card) {
  const head = (action) => h_flex().h(22).items_center().justify_between().child(label(t, "DESCRIPTION")).children(action);
  if (view.editing("desc")) {
    return v_flex().flex_none().gap(6).child(head([]))
      .child(field(t).py(7).border_color(t.accent).child(Textarea.new(view.edit.state).flex_1()))
      .child(h_flex().gap(8).items_center()
        .child(button(t, { id: "kb-desc-save", label: "Save", solid: true, run: (cx) => view.finishEdit(cx) }))
        .child(button(t, { id: "kb-desc-cancel", label: "Cancel", run: (cx) => view.cancelEdit(cx) }))
        .child(div().text_size(11).text_color(t.dim).child("Ctrl-Enter saves. Markdown works.")));
  }
  const edit = (cx) => view.startEdit("desc", card.description, cx, true);
  if (!card.description) {
    return v_flex().flex_none().gap(6).child(head([])).child(
      div().id("kb-desc-add").px(9).py(8).rounded(7).border_1().border_dashed().border_color(t.border).text_color(t.dim)
        .cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => edit(cx)).child("Add a description"));
  }
  return v_flex().flex_none().gap(6)
    .child(head([button(t, { id: "kb-desc-edit", label: "Edit", run: edit })]))
    .child(TextView.markdown(`kb-desc-${card.id}`, card.description).selectable(true).raw_html(false));
}

function steps(view, t, card, color) {
  const p = progress(card);
  const row = (s, i) => {
    const n = i + 1;
    const key = `step-${n}`;
    if (view.editing(key)) {
      return field(t).h(32).flex_none().border_color(t.accent).child(Input.new(view.edit.state).flex_1().h_full());
    }
    return h_flex().flex_none().px(6).py(5).gap(9).items_start().rounded(7).hover((el) => el.bg(t.hover))
      .child(
        h_flex().id(`kb-tick-${n}`).size(17).mt(1).flex_none().items_center().justify_center().rounded(5).border_1().cursor_pointer()
          .border_color(s.done ? color : t.input).when(s.done, (el) => el.bg(tint(color, "33")))
          .on_click((_e, cx) => view.change(args.tickStep(card.id, n, !s.done), cx, (c) => ({
            ...c, checklist: c.checklist.map((x, j) => (j === i ? { ...x, done: !s.done } : x)),
          }), card.id))
          .when(s.done, (el) => el.child(icon("check", 12, color))),
      )
      .child(
        div().id(`kb-step-${n}`).flex_1().min_w(0).whitespace_normal().cursor_text().text_color(s.done ? t.dim : t.foreground)
          .when(s.done, (el) => el.line_through())
          .on_click((_e, cx) => view.startEdit(key, s.text, cx)).child(s.text),
      )
      .child(iconButton(t, { id: `kb-step-rm-${n}`, name: "close", size: 11, tip: "Remove this step",
        run: (cx) => view.change(args.removeStep(card.id, n), cx, (c) => ({ ...c, checklist: c.checklist.filter((_, j) => j !== i) }), card.id) }));
  };
  return v_flex().flex_none().gap(6)
    .child(h_flex().h(22).gap(10).items_center().child(label(t, "STEPS"))
      .when(p.total > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child(`${p.done}/${p.total}`)).child(bar(t, p, color))))
    .child(v_flex().gap(1).children(card.checklist.map(row)))
    .child(field(t).h(32).flex_none().child(icon("plus", 12, t.dim)).child(Input.new(view.newStep).flex_1().h_full().ml(6)));
}

function history(t, card) {
  const who = (by) => ({ you: "by you", hook: "by itself", github: "from the issue" })[by] ?? "by the agent";
  const line = (h) => {
    if (h.start) return div().text_size(11).text_color(t.dim).child(`${h.look ? "Claude looked into it" : "Started by itself"}, ${ago(h.at)}`);
    if (!h.from && h.by === "github") return div().text_size(11).text_color(t.dim).child(`Came from GitHub, ${ago(h.at)}`);
    const what = h.from ? `${columnName(h.from)} to ${columnName(h.to)}` : `Created in ${columnName(h.to)}`;
    return div().text_size(11).text_color(t.dim).whitespace_normal().child(`${what} ${h.undo ? (h.to === "stuck" ? "(it couldn't start)" : "(start taken back)") : who(h.by)}, ${ago(h.at)}`);
  };
  return v_flex().flex_none().gap(5).child(label(t, "HISTORY")).children([...card.history].reverse().slice(0, 12).map(line));
}
