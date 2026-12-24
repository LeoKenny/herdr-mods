// GitHub: the dialog with the repos that are linked to the board, the check for new issues, and what the panel
// shows of a card's issue. The command does the work and has the rules ("GitHub" there); board.js says what is shown.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, TextView } from "gpui-base";
import { notify } from "herdr";
import { args, ago, address, checkDue, folderName, issueName, issueText, chatSays, hearsOf, peopleOf, likelyFolder } from "./board.js";
import { SHOWN, kanban, change } from "./store.js";
import { icon, iconButton, button, dialog, field, tint } from "./ui.js";

const CHECK_IN = 300_000; // ms a check may take: some requests for each repo, and the chats it starts
const CHAT_IN = 180_000;  // the start of a chat: another check first, a fetch, and Claude's start
const AGAIN = 60_000;     // ms before a check that failed is tried again

const checks = new Map(); // space -> { from, next }: when a check began, null when none runs; the earliest next one

const failed = (title, e) => notify({ title, body: e?.message ?? String(e), level: "error" });

export const checking = (space) => { const c = checks.get(space?.id); return !!c?.from && Date.now() - c.from < CHECK_IN; };

// Asks GitHub when it is time, or when the user asked for it. The board goes on meanwhile. Called by every open board, over
// and over; the time of the last check is in the board's file, so several of them don't ask more often.
export function checkIssues(view, cx, asked = false) {
  const space = view.space;
  if (!space || !view.board || checking(space)) return;
  if (!asked && (Date.now() < (checks.get(space.id)?.next ?? 0) || !checkDue(view.board))) return;
  const check = { from: Date.now(), next: 0 };
  checks.set(space.id, check);
  cx.spawn(async (cx) => {
    try { await kanban(space, args.checkIssues(), CHECK_IN); } catch (e) {
      if (asked && e?.code !== "checking") failed("Kanban: GitHub", e); // else it is on the links
    }
    Object.assign(check, { from: null, next: Date.now() + AGAIN });
    view.load(cx);
    cx.notify();
  });
  cx.notify();
}

// ------------------------------------------------------------------------------- the linked repos

export function openGitHub(view, cx) {
  view.finishEdit(cx);
  const add = InputState.new({ placeholder: "A project folder, or owner/repo" });
  add.on("submit", (_e, cx) => link(view, add.value(), cx));
  view.github = { add, edit: null, busy: false, error: null, removing: null };
  add.focus();
  cx.notify();
}

export function closeGitHub(view, cx) {
  stopEdit(view);
  view.github?.add.release();
  view.github = null;
  view.handle.focus();
  cx.notify();
}

function stopEdit(view) {
  view.github?.edit?.state.release();
  if (view.github) view.github.edit = null;
}

function link(view, text, cx) {
  const g = view.github, space = view.space, target = text.trim();
  if (!target || g.busy) return;
  Object.assign(g, { busy: true, error: null });
  cx.spawn(async (cx) => {
    try {
      await change(space, args.linkRepo(target), 90_000);
      if (view.github === g) g.add.set_value("");
      view.load(cx);
      if (view.space?.id === space.id) checkIssues(view, cx, true);
    } catch (e) { g.error = e?.message ?? String(e); }
    g.busy = false;
    cx.notify();
  });
  cx.notify();
}

// "Just do it" needs the project's folder: a link without one asks for that first, and then sets both.
const needsFolder = (l, settings) => settings.runs && settings.runs !== "no" && !l.folder && !settings.project;
const askFolder = (view, l, settings, cx) => startEdit(view, l, "project", likelyFolder(view.board, l.repo), cx, settings);
function set(view, l, settings, cx) {
  if (needsFolder(l, settings)) return askFolder(view, l, settings, cx);
  stopEdit(view);
  view.change(args.setRepo(l.repo, settings), cx);
}

// The label, the people of a setting, or the folder being typed for a link. `more`: the settings that go with it.
function startEdit(view, l, kind, value, cx, more = {}) {
  stopEdit(view);
  const state = InputState.new({ value, placeholder: { label: "Name of the label", project: "The project's folder on this computer" }[kind] ?? "GitHub names, with commas" });
  const save = (cx) => {
    const text = state.value().trim(), edit = view.github?.edit;
    if (edit?.state !== state || edit.busy) return;
    const settings = { project: { project: text, ...more }, label: { import: `label:${text}` } }[kind] ?? { [kind]: `users:${text}` }; // nobody named: only the user
    if (!text && ["project", "label"].includes(kind)) stopEdit(view);
    else if (needsFolder(l, settings)) return askFolder(view, l, settings, cx);
    else {
      Object.assign(edit, { busy: true, error: null });
      const open = () => view.github?.edit === edit;
      // What was typed stays there until it is saved: GitHub may not know one of the names.
      view.change(args.setRepo(l.repo, settings), cx, null, null,
        (e) => { Object.assign(edit, { busy: false, error: e?.message ?? String(e) }); return open() && SHOWN; },
        () => { if (open()) stopEdit(view); });
    }
    cx.notify();
  };
  state.on("submit", (_e, cx) => save(cx));
  view.github.edit = { repo: l.repo, kind, state, save, more };
  state.focus();
  cx.notify();
}

const small = (t, text, color = t.dim) => div().text_size(11).text_color(color).whitespace_normal().child(text);

function repo(view, t, l) {
  const g = view.github, id = l.repo.replace("/", "-"), edit = g.edit?.repo === l.repo ? g.edit : null;
  const row = (name, ...children) => h_flex().gap(10).items_start()
    .child(div().w(86).flex_none().pt(5).text_size(12).text_color(t.muted).child(name))
    .child(h_flex().flex_1().min_w(0).flex_wrap().gap(5).items_center().children(children.filter(Boolean)));
  const pick = (key, label, on, tip, run) => button(t, { id: `kb-gh-${id}-${key}`, label, on, tip, color: t.accent, run });
  const typed = () => field(t).h(26).w(edit.kind === "project" ? 360 : 260).border_color(t.accent).child(Input.new(edit.state).flex_1().h_full());
  const wrong = () => !!edit.error && div().w_full().child(small(t, `${edit.error[0].toUpperCase()}${edit.error.slice(1)}.`, t.blocked));
  const save = () => button(t, { id: `kb-gh-${id}-save`, label: edit.busy ? "Checking" : "Save", solid: true, run: (cx) => edit.save(cx) });
  const label = edit?.kind === "label";
  // Whose word counts: only the user's, that of the people they name, or everyone's.
  const people = (what, me, all, tips) => { // tips: of the user, the named people, and all
    const { rule: chosen, names } = peopleOf(l, what), typing = edit?.kind === what;
    const rule = chosen === "users" && !names.length ? "me" : chosen; // "all" of when the repo was private
    return [
      pick(`${what}-me`, me, !typing && rule === "me", tips[0], (cx) => set(view, l, { [what]: "me" }, cx)),
      typing ? typed() : pick(`${what}-users`, rule === "users" ? names.map((u) => `@${u}`).join(", ") : "Selected people", rule === "users", tips[1],
        (cx) => startEdit(view, l, what, names.join(", "), cx)),
      typing && save(),
      all && pick(`${what}-all`, all, !typing && rule === "all", tips[2], (cx) => set(view, l, { [what]: "all" }, cx)),
      typing && wrong(),
    ];
  };
  const runs = peopleOf(l, "runs").rule;
  const anyone = !l.private && (runs === "all" || peopleOf(l, "hears").rule === "all" || (l.chat === "auto" && peopleOf(l, "opens").rule === "all"));
  return v_flex().id(`kb-gh-${id}`).flex_none().p(12).gap(8).rounded(9).border_1().border_color(l.error ? tint(t.blocked, "66") : t.border)
    .child(h_flex().gap(8).items_center().child(icon("issue", 14, t.accent)).child(div().font_semibold().child(l.repo))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
        .child([l.private ? "private" : "public", l.folder ? folderName(l.folder) : "no folder", `read as ${l.account}`].join(" · ")))
      .child(g.removing === l.repo
        ? button(t, { id: `kb-gh-${id}-remove`, label: "Remove the link; its cards stay", name: "trash", color: t.blocked, on: true,
          run: (cx) => { g.removing = null; view.change(args.unlinkRepo(l.repo), cx); } })
        : iconButton(t, { id: `kb-gh-${id}-rm`, name: "trash", tip: "Remove this link", run: (cx) => { g.removing = l.repo; cx.notify(); } })))
    .when(!!l.error, (el) => el.child(small(t, l.error, t.blocked)))
    .when(!l.folder, (el) => el.child(row("Folder",
      edit?.kind === "project" ? typed() : pick("project", "Choose its folder", false, "Without one, Claude sees no code there", (cx) => startEdit(view, l, "project", likelyFolder(view.board, l.repo), cx)),
      edit?.kind === "project" && save(), edit?.kind === "project" && wrong())))
    .when(!!edit?.more.runs, (el) => el.child(small(t, "\"Just do it\" works in the project's folder, so say where it is on this computer. Save then sets both.", t.working)))
    .child(row("Comes in",
      pick("all", "All open issues", !label && l.rule === "all", null, (cx) => set(view, l, { import: "all" }, cx)),
      pick("assigned", "Assigned to me", !label && l.rule === "assigned", null, (cx) => set(view, l, { import: "assigned" }, cx)),
      label ? typed() : pick("label", l.rule === "label" ? `Label: ${l.label}` : "With a label", l.rule === "label", null, (cx) => startEdit(view, l, "label", l.label ?? "", cx)),
      label && save(), label && wrong()))
    .child(row("Chat starts",
      pick("button", "By my button", l.chat === "button", "Plan in the issue, on a card", (cx) => set(view, l, { chat: "button" }, cx)),
      pick("auto", "Automatically", l.chat === "auto", "For issues that are opened after you linked the repo", (cx) => set(view, l, { chat: "auto" }, cx))))
    .when(l.chat === "auto", (el) => el.child(row("For issues by", ...people("opens", "Me", "All",
      ["New issues that you open", "New issues of you and the people you name", "Every new issue, whoever opens it"]))))
    .child(row("Claude hears", ...people("hears", "Only me", "Everyone",
      ["Your comments, and those of the people who agree", "Your comments, and those of the people you name", "The comments of everyone who can write there"])))
    .child(row("Who agrees", ...people("approve", "Only me", null,
      ["Only your \"I agree\" moves the planned cards to Tasks. Later, only your answers and \"add more context\" count",
        "The same goes for the people you name. Claude hears them, too"])))
    .child(row("Just do it",
      pick("runs-no", "Never", runs === "no" && edit?.kind !== "runs", "Every issue waits in Ideas for you or for a plan", (cx) => set(view, l, { runs: "no" }, cx)),
      ...people("runs", "Me", "Always", ["New issues that you open are done without planning, up to Review", "New issues of you and the people you name are done without planning, up to Review",
        "Every new issue is done without planning, up to Review, whoever opens it"])))
    .when(runs !== "no", (el) => el.child(small(t, `Up to 3 at once. You still accept each result.${l.chat === "auto" ? " An issue that isn't simple comes back to Ideas, or is planned in its comments if chats start for its author." : " An issue that isn't simple comes back to Ideas."}`)))
    .when(anyone, (el) => el.child(small(t, "This repo is public: anyone on GitHub can have Claude work on what they write, which uses up your limits.", t.working)));
}

export function githubDialog(view, t) {
  const g = view.github, links = view.board?.github?.links ?? [], busy = checking(view.space);
  const last = links.map((l) => l.checked).filter(Boolean).sort()[0];
  const folders = view.folders().filter((f) => !links.some((l) => l.folder === f)).slice(0, 5);
  return dialog(t, "kb-github", 640, [
    v_flex().gap(2).child(div().text_size(15).font_semibold().child("GitHub issues"))
      .child(small(t, "Open issues of these repos come in as cards in Ideas. What changes on GitHub later only flags the card.")),
    ...(links.length ? [v_flex().id("kb-github-links").gap(8).max_h(460).overflow_y_scroll().children(links.map((l) => repo(view, t, l)))] : []),
    v_flex().flex_none().gap(6)
      .child(h_flex().gap(8).items_center()
        .child(field(t).h(32).flex_1().child(Input.new(g.add).flex_1().h_full()))
        .child(button(t, { id: "kb-gh-add", label: g.busy ? "Linking" : "Link a repo", name: "link", solid: true, run: (cx) => link(view, g.add.value(), cx) })))
      .when(!!g.error, (el) => el.child(small(t, g.error, t.blocked)))
      .when(folders.length > 0, (el) => el.child(h_flex().flex_wrap().gap(5).items_center().child(small(t, "Folders of this space:"))
        .children(folders.map((f) => button(t, { id: `kb-gh-folder-${f}`, label: folderName(f), name: "folder", tip: view.shortPath(f), run: (cx) => link(view, f, cx) }))))),
    h_flex().gap(8).items_center()
      .child(div().flex_1().min_w(0).child(small(t, busy ? "Asking GitHub" : last ? `Checked ${ago(last)}, and every few minutes while a board is open` : "")))
      .when(links.length > 0, (el) => el.child(button(t, { id: "kb-gh-check", label: "Check now", name: "refresh", run: (cx) => checkIssues(view, cx, true) })))
      .child(button(t, { id: "kb-gh-close", label: "Close", solid: true, run: (cx) => closeGitHub(view, cx) })),
  ]);
}

// ---------------------------------------------------------------------------- the issue of a card

// Starts the chat in the issue's comments, or opens the one it had again.
export function startChat(view, card, cx) {
  const space = view.space, key = `${space.id} ${card.id}`;
  if (view.chats.has(key)) return;
  view.chats.add(key);
  cx.spawn(async (cx) => {
    try { await kanban(space, args.issueChat(card.id), CHAT_IN); } catch (e) { failed(`Kanban #${card.id}`, e); }
    view.chats.delete(key);
    view.load(cx);
    cx.notify();
  });
  cx.notify();
}

const box = (t, color, children) => v_flex().flex_none().p(10).gap(6).rounded(8).border_1().border_color(tint(color, "66")).bg(tint(color, "12")).children(children);
const head = (color, text) => div().text_size(11).font_semibold().text_color(color).child(text);

export function issuePart(view, t, card) {
  const issue = card.issue;
  if (!issue) return [];
  const link = (view.board.github?.links ?? []).find((l) => l.repo.toLowerCase() === issue.repo.toLowerCase());
  const parts = [h_flex().flex_none().flex_wrap().gap(8).items_center()
    .child(div().flex_none().text_size(11).font_semibold().text_color(t.dim).child("GITHUB ISSUE"))
    .child(button(t, { id: "kb-issue-open", label: issueName(card), name: "issue", tip: "Open it in the browser", run: (cx) => cx.open_url(issue.url) }))
    .child(small(t, `by @${issue.author}${issue.closed && !issue.gone && card.column !== "done" ? ", closed on GitHub" : ""}`))];
  if (issue.gone && card.column !== "done") {
    parts.push(box(t, t.blocked, [head(t.blocked, `The issue was ${issue.gone} on GitHub`),
      small(t, "The card stays as it is, and nothing is posted there any more. If you don't need it either, delete it with the bin at the top.", t.foreground)]));
  }
  if (issue.edited) {
    parts.push(box(t, t.working, [
      head(t.working, "It was edited on GitHub"),
      div().whitespace_normal().font_semibold().child(issue.edited.title),
      TextView.markdown(`kb-issue-edited-${card.id}`, issueText(issue.edited.text)).selectable(true).raw_html(false),
      h_flex().flex_wrap().gap(6)
        .when(issue.lead, (el) => el.child(button(t, { id: "kb-issue-take", label: "Take the new text", name: "check", run: (cx) => view.change(args.takeEdit(card.id), cx) })))
        .child(button(t, { id: "kb-issue-dismiss", label: "Keep the card as it is", run: (cx) => view.change(args.dismissEdit(card.id), cx) })),
    ]));
  }
  if (issue.ready && card.column === "ideas") {
    const agreed = issue.ready.agreed.map((u) => `@${u}`).join(", ");
    parts.push(box(t, t.ansi2, [head(t.ansi2, "The plan is ready"),
      small(t, `${agreed ? `${agreed} agreed. ` : "It is posted in the issue. "}Move the card to Tasks to agree, or comment "I agree" there.`, t.foreground)]));
  }
  if (card.chat?.error && card.column === "ideas") parts.push(box(t, t.blocked, [head(t.blocked, "The chat in the issue"), small(t, card.chat.error, t.foreground)]));
  if (issue.question?.error) {
    parts.push(box(t, t.blocked, [head(t.blocked, "The question isn't in the issue yet"), small(t, `${issue.question.error}. Every check tries it again. You can also answer it in the session.`, t.foreground)]));
  }
  if (issue.more && card.column === "review") {
    parts.push(box(t, t.working, [head(t.working, "More context came in the issue"), small(t, "The work was finished before it. Send the card back to have it worked in.", t.foreground),
      ...issue.context.filter((c) => c.note).map((c) => TextView.markdown(`kb-issue-more-${card.id}-${c.id}`, issueText(`**@${c.by}:** ${c.text}`)).selectable(true).raw_html(false))]));
  }
  if (card.column === "ideas" && (issue.run?.wanted || issue.run?.error)) {
    const { wanted, error } = issue.run;
    parts.push(box(t, error ? t.blocked : t.working, [head(error ? t.blocked : t.working, error ? "\"Just do it\" didn't start by itself" : "\"Just do it\" starts by itself"),
      small(t, error ? `${error[0].toUpperCase()}${error.slice(1)}.${wanted ? " Every check tries it again." : ""}` : "As soon as fewer than 3 such cards are in Executing. To stop it, move the card to Tasks.", t.foreground)]));
  }
  if (issue.status?.error) {
    parts.push(box(t, t.working, [head(t.working, "Its Status in the GitHub Project didn't follow"), small(t, issue.status.error, t.foreground)]));
  }
  if (issue.report?.error) {
    parts.push(box(t, t.blocked, [head(t.blocked, "The result isn't in the issue yet"), small(t, `${issue.report.error}. Every check tries it again.`, t.foreground),
      h_flex().child(button(t, { id: "kb-issue-again", label: "Try again", name: "refresh", run: (cx) => checkIssues(view, cx, true) }))]));
  }
  if (issue.lead && link && !issue.gone && (card.column === "ideas" || view.chatState(card))) parts.push(chat(view, t, card, link));
  if (card.column === "review" && link && !issue.gone) parts.push(small(t, `Accept posts the result below as a comment in this ${link.private ? "private" : "public"} repo.`));
  if (issue.lead && issue.text) {
    parts.push(v_flex().flex_none().p(10).gap(4).rounded(8).border_1().border_color(t.border)
      .child(head(t.dim, `WHAT @${issue.author.toUpperCase()} WROTE`))
      .child(TextView.markdown(`kb-issue-${card.id}`, issueText(issue.text)).selectable(true).raw_html(false)));
  }
  return parts;
}

function chat(view, t, card, link) {
  const state = view.chatState(card), says = chatSays(card, state), open = state && !["closed", "starting"].includes(state);
  const start = (label, solid) => button(t, { id: "kb-issue-chat", label, name: "chat", solid, run: (cx) => startChat(view, card, cx) });
  return v_flex().flex_none().gap(6)
    .child(h_flex().gap(8).items_center().flex_wrap()
      .when(!!says, (el) => el.child(icon("chat", 13, says.color(t))).child(div().text_color(says.color(t)).child(says.text)))
      .when(!!open, (el) => el.child(button(t, { id: "kb-issue-go", label: "Go to it", run: () => view.goToSession(card.chat) })))
      .when(!state, (el) => el.child(start("Plan in the issue", false)))
      .when(state === "closed", (el) => el.child(start("Open it again", false))))
    .child(small(t, state ? "A new reply reaches it by itself, also when its tab is closed."
      : `Claude asks its questions in the issue's comments and posts the plan there. It hears ${hearsOf(link)}, can read the repo's code and nothing else.`));
}
