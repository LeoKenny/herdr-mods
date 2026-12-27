// Kanban: the tasks of a space in six columns, in a tab of that space. `mod.open kanban` (a key) goes
// to that tab, opening it the first time, and back from it (tabs.js). waiting.js is the count in the
// sidebar.
//
// Cards are changed by the user here and by agents with the `kanban` command; both go through that
// command (store.js), and the board reads its file again when it changes. detail.js draws the panel
// of the open card, start.js what is asked about its session, session.js starts and talks to it,
// board.js holds the logic, ui.js the small pieces.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Textarea, TextareaState } from "gpui-base";
import { spaces, panes, agents, terminals, home, theme, settings, props, run, closeOverlay, notify, watchFolder, nextCommand, checking } from "herdr";
import {
  COLUMNS, DONE_DAYS, STATES, columnCards, columnName, progress, folderName, dropBefore, place, noteFor,
  sessionState, linkState, chatState, chatSays, issueName, issueNotes, helpersNow, keyOf, setupText, sameFolder, placeOf, asksToStart, startHow, mergeHow, address, args, acceptsNow, workLine, noteOf, unmet, needsLine, acceptAfter, workedBefore, quickPending, canQuick, stateOn, tabName, ticksAtFirst, hasSessions, canDeleteSessions, pastSessions, pastLink,
  COLUMN_MIN, GAP, fit,
} from "./board.js";
import { BOARDS, SHOWN, kanban, loadBoard, change, acceptCard } from "./store.js";
import { icon, iconButton, button, bar, field, tint, dialog } from "./ui.js";
import { detail } from "./detail.js";
import { secureMark } from "./secure.js";
import { giveSession, reopen, isRepository, setupOf, quickSetup } from "./session.js";
import { setupDialog, startDialog } from "./start.js";
import { sessionsDialog, loadSessions, rowState, eraseTicked } from "./sessions.js";
import { activeSpace, activeTab, boardPane, cameFrom, wanted, keepFirst, toggleBoard } from "./tabs.js";
import { serveRequests, lookAgain } from "./requests.js";
import { checkIssues, openGitHub, closeGitHub, githubDialog } from "./github.js";
import { attach, newBatch, pasteInto, dropInto, dropBatch, fetchShown, viewer, thumbs } from "./images.js";
import { chatHere, toggleChat, keepWidth, endHidden } from "./chat.js";
import { Counter, WaitingList, recount } from "./waiting.js";

const POLL_REMOTE = 5_000; // another machine's folder can't be watched
const DRAG_FROM = 6;       // px the pointer moves before a press becomes a drag
const UNDO = 5_000;        // to take back a move that starts the work
const STRIP = 44;          // an empty column when the window is narrow

const zoom = () => settings()?.zoom || 1;

// A text area where Ctrl-Enter confirms. The key types a line break before it is reported; `confirm`
// gets the text without it.
function textArea(options, rows, confirm) {
  const state = TextareaState.new(options);
  state.set_auto_grow(...rows);
  let before = options.value ?? "", now = before;
  state.on("change", () => { before = now; now = state.value(); });
  state.on("submit", (e, cx) => {
    if (!e.secondary) return;
    const breaks = (text) => text.split("\n").length;
    confirm(cx, state.value() === now && breaks(now) === breaks(before) + 1 ? before : now);
  });
  return state;
}

export default class Kanban extends View {
  init(_props, cx) {
    const { overlay, role } = props() ?? {};
    this.part = role === "side" ? new Counter(cx) : role === "waiting" ? new WaitingList(cx) : null;
    if (this.part) return;
    this.launcher = !!overlay; // `mod.open` shows an overlay: it only finds the tab, and goes
    if (overlay) {
      cx.spawn(async () => {
        try { toggleBoard(); } finally { closeOverlay(overlay); }
      });
      return;
    }
    this.space = null;
    this.board = null;    // { cards }, or null until it is read
    this.error = null;
    this.query = "";
    this.openId = null;   // the card in the panel
    this.edit = null;     // { key, state, from }: the one field being edited
    this.adding = null;   // { column, state }: the new card being typed
    this.note = null;     // { id, column, before, kind, state }: a move waiting for its note
    this.ask = null;      // { id, before, note, busy, repo, worktree, list, moved }: a card waiting for who does it
    this.sessionsDlg = null; // { id, rows, ticked, busy, failed, deleting }: the sessions of a card, to erase
    this.accepting = null; // { id }: an accepted card with no branch written; the user says what to do
    this.merging = new Set(); // cards that the command is accepting now: it merges and pushes
    this.taking = null;   // the running session that was clicked although it has a card
    this.linking = false; // the open card shows the running sessions
    this.choosing = false; // the open card shows the models and efforts
    this.needing = false; // the open card shows the search for a card to wait for
    this.named = new Set(); // tabs that got their name here: the command can't name the ones it makes
    this.setup = false;   // the settings of sessions are shown
    this.github = null;   // { add, edit, busy, error, removing }: the linked repos are shown
    this.chats = new Set(); // "space card" whose chat in the issue is being started
    this.soon = [];       // { id, back, until }: cards whose session is about to be told to work
    this.drag = null;     // { id, x, y, live, at, over }: a pressed or dragged card
    this.dragged = false; // the press that just ended was a drag, not a click
    this.viewing = null;  // { src, name }: the image that is shown large
    this.attaching = new Map(); // card id -> how many images are on their way to it
    this.fetched = new Map(); // images of another machine's cards: where the copy is -> "loading", "ready" or "failed"
    this.deleting = false;
    this.allDone = false;
    this.states = "";     // of the cards' sessions, as last drawn
    this.opening = new Set(); // cards whose session is being opened
    this.held = new Set();    // cards whose message hc holds while the user types in its session
    this.reopened = new Map(); // past sessions resumed here: id -> terminal, null while it opens
    this.shown = false;   // the board's tab is the one on screen
    this.beside = false;  // the Kanban agent's chat is in the board's tab
    this.chatBusy = false; // the Kanban agent's pane is being opened, shown or hidden
    this.pending = 0;     // changes on their way: what is read meanwhile is already old
    this.queue = Promise.resolve();
    this.width = 0;
    this.readAt = 0;
    this.handle = cx.focus_handle();
    this.search = InputState.new({ placeholder: "Search cards" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value(); cx.notify(); });
    this.needSearch = InputState.new({ placeholder: "Wait for which card?" });
    this.needSearch.on("change", (_e, cx) => cx.notify());
    this.newStep = InputState.new({ placeholder: "Add a step" });
    this.newStep.on("submit", (_e, cx) => this.addStep(cx));
    this.newStep.on("paste_other", (_e, cx) => this.pasteImage(this.openId, cx));
    this.handle.focus();
    if (checking()) return;
    this.follow(cx);
    cx.timer.every(200, (cx) => this.follow(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) !== "focus" || this.typing()) continue;
        this.handle.focus();
        cx.notify();
      }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        // The folder is missing until the first card of this machine is made.
        try { await watchFolder(BOARDS()); } catch { await cx.sleep(3_000); }
        lookAgain(null);
        if (this.space && !this.space.machine) this.load(cx);
      }
    });
  }

  async close(cx) {
    if (this.launcher || this.part) return;
    this.finishEdit(cx); // typed text isn't lost when the board closes over it
    for (const s of this.soon.splice(0)) this.putBack(s, cx); // nobody would start it any more
    await endHidden(this, cx);
    await this.queue;
  }

  // ------------------------------------------------------------------------------ the board's data

  // The board belongs to the space it was opened in.
  follow(cx) {
    const space = spaces().find((s) => s.id === props()?.space) ?? activeSpace();
    const tab = space && activeTab(space);
    const shown = !!space?.active && boardPane(space)?.tab === tab;
    const appeared = shown && !this.shown;
    this.shown = shown;
    if (space) keepFirst([space]);
    serveRequests(cx);
    // A tab with only a mod gets no keyboard when it is selected.
    if (appeared && !this.typing() && boardPane(space)?.focused) this.handle.focus();
    // Nor when the chat beside it goes, hidden or ended.
    const beside = shown && this.chat().where === "beside";
    if (this.beside && !beside && shown && !this.typing() && boardPane(space)?.focused) this.handle.focus();
    this.beside = beside;
    if (space?.active && !shown) cameFrom.set(space.id, tab);
    if (space?.id !== this.space?.id) {
      if (this.space) this.openCard(null, cx);
      for (const s of this.soon.splice(0)) this.putBack(s, cx); // nobody would start it any more
      this.stopAdding();
      this.note = this.drag = this.ask = this.sessionsDlg = this.viewing = null;
      if (this.github) closeGitHub(this, cx);
      this.space = space;
      this.board = this.error = null;
      this.load(cx);
      cx.notify();
      return;
    }
    this.space = space; // its name and tabs may have changed
    this.startDue(cx);
    checkIssues(this, cx);
    this.nameTabs(space);
    if (shown) fetchShown(this, cx);
    if (this.board && wanted.has(space?.id)) this.openWanted(space, cx);
    // "Starting" ends with time, not with something Herdr would redraw for.
    const states = shown && this.board ? this.board.cards.map((c) => [this.sessionState(c), this.chatState(c), ...(c.helpers ?? []).map((h) => this.linkState(h)), ...pastSessions(c).map((s) => this.linkState(this.pastLink(c, s)))]).join() + this.chat().state : this.states;
    if (states !== this.states) cx.notify();
    this.states = states;
    if (space?.machine && shown && (appeared || Date.now() - this.readAt > POLL_REMOTE)) this.load(cx);
  }

  // A queued card is started by the command, in a tab without a name.
  nameTabs(space) {
    for (const [link, name] of (this.board?.cards ?? []).flatMap((c) => [[c.session, tabName(c)], [c.chat, `#${c.id} in the issue`]])) {
      if (!link?.started || !link.terminal || this.named.has(link.terminal)) continue;
      const at = address(space, link.terminal), pane = panes().find((p) => p.terminal === at);
      const tab = pane && space.tabs.find((x) => x.id === pane.tab);
      if (!tab) continue;
      this.named.add(link.terminal);
      if (!tab.named && tab.panes === 1) run("tab.rename", { id: tab.id, name });
    }
  }

  // The card that was clicked in the sidebar's list. A board elsewhere may not have read it yet.
  openWanted(space, cx) {
    const { card, until } = wanted.get(space.id);
    if (this.card(card) || this.typing() || Date.now() > until) {
      wanted.delete(space.id);
      if (this.card(card) && !this.typing()) this.openCard(card, cx);
    } else if (Date.now() - this.readAt > 1_500) this.load(cx);
  }

  load(cx) {
    const space = this.space;
    if (!space) return;
    this.readAt = Date.now();
    cx.spawn(async (cx) => {
      let board = this.board, error = null;
      try { board = await loadBoard(space); } catch (e) { error = e?.message ?? String(e); }
      if (this.pending || this.space?.id !== space.id) return;
      if (error === this.error && JSON.stringify(board) === JSON.stringify(this.board)) return;
      this.board = board;
      this.error = error;
      // Deleted elsewhere, maybe by the Kanban agent: the keyboard stays in the chat the user types in.
      if (this.openId != null && !this.card(this.openId)) this.openCard(null, cx, !!boardPane(space)?.focused);
      cx.notify();
    });
  }

  card(id) {
    return this.board?.cards.find((c) => c.id === id) ?? null;
  }

  // Runs a change, one after the other: the arguments of the command, or a function that does it. `edit` shows it at once: it gets the card with `id` and
  // returns the changed one, or without an `id` all the cards. `failed` runs if it wasn't saved, `saved`
  // gets the command's answer.
  change(command, cx, edit, id, failed, saved) {
    const space = this.space;
    if (!space || !this.board) return;
    if (edit) {
      const cards = id == null ? edit(this.board.cards) : this.board.cards.map((c) => (c.id === id ? edit(c) : c));
      this.board = { ...this.board, cards };
    }
    this.pending++;
    const before = this.queue;
    this.queue = (async () => {
      await before;
      let answer = null;
      try { answer = await (typeof command === "function" ? command(space) : change(space, command)); } catch (e) {
        if (failed?.(e) !== SHOWN) notify({ title: "Kanban", body: e?.message ?? String(e), level: "error" });
      }
      this.pending--;
      recount(space.machine);
      return answer;
    })();
    const done = this.queue;
    cx.spawn(async (cx) => { const answer = await done; if (answer && this.space?.id === space.id) saved?.(answer, cx); if (!answer) cx.notify(); if (!this.pending) this.load(cx); });
    cx.notify();
  }

  // -------------------------------------------------------------------------------- what cards do

  // Moves a card; a move that needs a note asks for it first.
  move(id, column, before, cx) {
    const card = this.card(id);
    if (!card) return;
    if (acceptsNow(card, column)) return this.accept(id, cx);
    const kind = noteFor(card, column);
    if (!kind) return this.go(id, column, before, "", cx);
    this.finishEdit(cx);
    const placeholder = kind === "stuck" ? "What is it waiting for?" : "What is missing or wrong?";
    const state = textArea({ placeholder }, [3, 10], (cx, text) => this.finishNote(cx, true, text));
    this.note = { id, column, before, kind, state };
    state.focus();
    cx.notify();
  }

  // Accept of a card in Review. The command merges and pushes the work and removes its branch and worktree.
  // What needs a person goes back to Executing with the merging mark, where a session finishes the work.
  // `mode` is the answer to a card with no branch.
  accept(id, cx, mode) {
    const space = this.space, key = `${space?.id} ${id}`;
    if (!space || !this.card(id) || this.merging.has(key)) return;
    this.finishEdit(cx);
    this.accepting = null;
    this.merging.add(key);
    cx.spawn(async (cx) => {
      await this.queue; // the changes made before this one are saved first
      try {
        const card = await acceptCard(space, id, mode);
        if (this.space?.id === space.id) this.board = { ...this.board, cards: this.board.cards.map((c) => (c.id === id ? card : c)) };
        if (card.column === "executing") this.give(id, mergeHow(card), cx);
      } catch (e) {
        if (e.code === "no-branch") this.accepting = { id };
        else notify({ title: `Kanban #${id}`, body: e?.message ?? String(e), level: "error" });
      } finally {
        this.merging.delete(key);
      }
      this.load(cx);
      cx.notify();
    });
    cx.notify();
  }

  // Moves a card; entering Executing also starts the work.
  go(id, column, before, note, cx) {
    const card = this.card(id);
    this.soon = this.soon.filter((s) => s.id !== id);
    if (!card || column !== "executing" || card.column === "executing") return this.moveNow(id, column, before, note, cx);
    if (quickPending(card)) return this.moveNow(id, column, before, note, cx); // the command begins its phase again
    if (unmet(this.board.cards, card).length) return this.moveNow(id, column, before, note, cx, false, { queue: true });
    const busy = sameFolder(this.board.cards, card);
    if (!busy || workedBefore(card)) return this.goOn(card, before, note, busy, cx);
    const space = this.space; // a new session in a repository has a worktree of its own, so nobody is in its way
    cx.spawn(async (cx) => {
      const repo = await isRepository(space, card.project);
      if (this.space?.id === space.id && this.card(id)?.column === card.column) this.goOn(this.card(id), before, note, repo ? null : busy, cx);
    });
  }

  // "Just do it": the command starts a session that looks into the idea, and one that does it. It holds
  // the card until the time to undo is over.
  justDo(id, cx) {
    const card = this.card(id);
    if (card?.column !== "ideas") return;
    this.finishEdit(cx);
    this.soon = this.soon.filter((s) => s.id !== id);
    this.soon.push({ id, back: placeOf(this.board.cards, card), until: Date.now() + UNDO, how: { kind: "quick" } });
    this.moveNow(id, "executing", null, "", cx, false, { quick: true, hold: true, setup: quickSetup() });
  }

  goOn(card, before, note, busy, cx) {
    const id = card.id;
    if (asksToStart(card, this.sessionState(card), busy)) return this.askToStart(card, { before, note, busy: sameFolder(this.board.cards, card) }, cx);
    this.soon.push({ id, back: placeOf(this.board.cards, card), until: Date.now() + UNDO, how: startHow(card) });
    this.moveNow(id, "executing", before, note, cx);
  }

  askToStart(card, more, cx) {
    this.finishEdit(cx);
    this.taking = null;
    const ask = this.ask = { id: card.id, before: null, note: "", busy: null, repo: false, worktree: false, list: false, moved: card.column === "executing", ...more };
    this.handle.focus();
    if (ask.busy) {
      const space = this.space;
      cx.spawn(async (cx) => { ask.repo = ask.worktree = await isRepository(space, card.project); cx.notify(); });
    }
    cx.notify();
  }

  // The answer: how to give the card a session, or null when the user does the work.
  startWork(how, cx) {
    const { id, before, note, moved, worktree } = this.ask;
    const card = this.card(id);
    this.closeDialog(cx);
    if (!card) return;
    const back = moved ? null : placeOf(this.board.cards, card);
    if (!moved) this.moveNow(id, "executing", before, note, cx, false, how ? {} : { mine: true });
    if (how) this.give(id, { ...how, worktree }, cx, back);
  }

  // Takes back a move into Executing (Undo, or a start that failed): the work doesn't count as started.
  putBack({ id, back }, cx) {
    if (this.card(id)?.column !== "executing") return;
    const before = this.card(back.before)?.column === back.column ? back.before : null;
    this.moveNow(id, back.column, before, back.note, cx, true);
  }

  startDue(cx) {
    const due = this.soon.filter((s) => s.until <= Date.now());
    if (!due.length) return;
    this.soon = this.soon.filter((s) => !due.includes(s));
    for (const s of due) {
      if (this.card(s.id)?.column !== "executing") continue;
      if (s.how.kind === "quick") this.change(args.release(s.id), cx, (c) => (c.queued ? { ...c, queued: { ...c.queued, hold: false } } : c), s.id);
      else this.give(s.id, s.how, cx, s.back);
    }
    cx.notify();
  }

  undoStart(s, cx) {
    this.soon = this.soon.filter((x) => x !== s);
    this.putBack(s, cx);
    cx.notify();
  }

  openSetup(cx) {
    this.finishEdit(cx);
    this.setup = true;
    this.handle.focus();
    cx.notify();
  }

  closeDialog(cx) {
    if (this.setup) this.setup = false; // it can be over the other one
    else if (this.accepting) this.accepting = null;
    else this.ask = null;
    this.handle.focus();
    cx.notify();
  }

  moveNow(id, column, before, note, cx, undo = false, start = {}) {
    const cards = this.board.cards;
    const enters = column === "executing" && this.card(id)?.column !== "executing";
    let moved = place(cards, id, column, before);
    if (moved === cards) return cx.notify();
    if (enters && start.queue) moved = moved.map((c) => (c.id === id ? { ...c, queued: { now: false, starting: null } } : c));
    if (enters && start.quick) moved = moved.map((c) => (c.id === id ? { ...c, quick: { phase: "look" }, queued: { now: false, starting: null, hold: true } } : c));
    this.change(args.move(id, column, before, note, undo, enters ? { setup: setupOf("work"), ...start } : {}), cx, () => moved);
  }

  // A queued card starts although it still waits for something.
  startNow(id, cx) {
    this.soon = this.soon.filter((s) => s.id !== id);
    this.change(args.now(id), cx, (c) => ({ ...c, queued: { ...c.queued, now: true } }), id);
  }

  searchNeeds(on, cx) {
    this.finishEdit(cx);
    this.needing = on;
    this.needSearch.set_value("");
    if (on) this.needSearch.focus(); else this.handle.focus();
    cx.notify();
  }

  addNeed(id, other, cx) {
    this.change(args.need(id, other, "done"), cx, (c) => ({ ...c, needs: [...(c.needs ?? []), { id: other, when: "done" }] }), id);
    this.searchNeeds(false, cx);
  }

  finishNote(cx, go, text = this.note?.state.value()) {
    const n = this.note;
    if (!n) return;
    this.note = null;
    if (go) this.go(n.id, n.column, n.before, text, cx);
    n.state.release();
    this.handle.focus();
    cx.notify();
  }

  remove(card, cx) {
    this.sessionsDlg = null;
    this.openCard(null, cx);
    this.change(args.remove(card.id), cx, (cards) => cards.filter((c) => c.id !== card.id));
  }

  // ----------------------------------------------------------------------- the sessions of a card

  // Opens the list of a card's sessions. `deleting`: the card is to be deleted, too.
  openSessions(card, deleting, cx) {
    const space = this.space;
    const d = this.sessionsDlg = { id: card.id, rows: [], ticked: new Set(), busy: true, failed: [], deleting };
    this.handle.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        d.rows = await loadSessions(space, card);
        d.ticked = ticksAtFirst(card, d.rows, (r) => rowState(this, r));
      } catch (e) {
        d.failed = [{ session: "", reason: e?.message ?? String(e) }];
      }
      d.busy = false;
      cx.notify();
    });
  }

  // Ends and erases the ticked sessions. `then` "card": the card goes too, but only if nothing failed.
  eraseSessions(card, cx, then) {
    const space = this.space, d = this.sessionsDlg;
    if (!d) return;
    d.busy = true;
    d.failed = [];
    cx.notify();
    cx.spawn(async (cx) => {
      let result = { erased: [], failed: [] };
      try {
        result = await eraseTicked(space, card, d.rows, d.ticked, cx);
      } catch (e) {
        result.failed = [{ session: "", reason: e?.message ?? String(e) }];
      }
      this.load(cx);
      if (then === "card" && !result.failed.length) return this.remove(card, cx);
      if (!result.failed.length) { this.sessionsDlg = null; d.busy = false; return cx.notify(); }
      try { d.rows = await loadSessions(space, card); } catch {}
      d.ticked = new Set();
      d.failed = result.failed;
      d.busy = false;
      cx.notify();
    });
  }

  // ----------------------------------------------------------------------------- the card's session

  sessionState(card) {
    if (this.opening.has(card.id)) return this.held.has(card.id) ? "held" : "starting";
    return sessionState(card, this.space, agents(), terminals());
  }

  linkState(link) {
    return linkState(link, this.space, agents(), terminals());
  }

  // The chat in the comments of the card's issue.
  chatState(card) {
    return this.chats.has(`${this.space?.id} ${card.id}`) ? "starting" : chatState(card, this.space, agents(), terminals());
  }

  chat() {
    return chatHere(this.space, this.board?.agent);
  }

  // The button of the Kanban agent.
  toggleAgent(cx) {
    if (this.chatBusy || !this.space || !this.board) return;
    this.finishEdit(cx);
    this.chatBusy = true;
    cx.spawn(async (cx) => {
      try { await toggleChat(this, cx); } catch (e) {
        notify({ title: "Kanban agent", body: e?.message ?? String(e), level: "error" });
      }
      this.chatBusy = false;
      this.load(cx);
      cx.notify();
    });
    cx.notify();
  }

  // Shows a session's tab. A child may run in none: Herdr then shows it over the board, and can keep it as a tab.
  goToSession(link) {
    if (!link?.terminal) return;
    const terminal = address(this.space, link.terminal);
    run(panes().some((p) => p.terminal === terminal) ? "agent.focus" : "terminal.peek", { terminal });
  }

  // A past session of a card, where it runs now.
  pastLink(card, s) {
    const terminal = this.reopened.get(s.id);
    return terminal ? { ...s, terminal } : pastLink(s, card, this.board.cards);
  }

  resumePast(card, s, cx) {
    if (this.reopened.get(s.id) === null) return;
    const space = this.space;
    this.reopened.set(s.id, null);
    cx.spawn(async (cx) => {
      try {
        this.reopened.set(s.id, await reopen(space, card, s, cx));
      } catch (e) {
        this.reopened.delete(s.id);
        notify({ title: `Kanban #${card.id}`, body: e?.message ?? String(e), level: "error" });
      }
      cx.notify();
    });
  }

  // Gives a card a session (`how`: see giveSession). If that fails the card goes `back`.
  give(id, how, cx, back = null) {
    if (this.opening.has(id)) return;
    const space = this.space;
    if (this.edit?.id === id) this.finishEdit(cx); // an edit of another card goes on
    this.opening.add(id);
    const saved = this.queue; // the agent must read the card as it is now
    cx.spawn(async (cx) => {
      try {
        await saved;
        const card = await kanban(space, ["show", String(id)]); // as saved: it may be queued after all
        if (card.queued) return;
        const held = (on) => { if (on) this.held.add(id); else this.held.delete(id); cx.notify(); };
        if (this.space?.id === space.id) await giveSession(space, card, how, cx, held);
      } catch (e) {
        notify({ title: `Kanban #${id}`, body: e?.message ?? String(e), level: "error" });
        if (back) this.putBack({ id, back }, cx);
      } finally {
        this.opening.delete(id);
        this.held.delete(id);
        this.load(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  // Takes a session off a card: a helper, or the main one.
  unlink(id, link, cx) {
    this.change(args.unlink(id, link), cx, (c) => (c.session && keyOf(c.session) === keyOf(link) ? { ...c, session: null }
      : { ...c, helpers: (c.helpers ?? []).filter((h) => keyOf(h) !== keyOf(link)) }), id);
  }

  makeMain(id, link, cx) {
    this.change(args.main(id, link), cx, (c) => ({ ...c, session: link,
      helpers: [...(c.session ? [{ ...c.session, parent: null }] : []), ...c.helpers.filter((h) => keyOf(h) !== keyOf(link))] }), id);
  }

  addStep(cx) {
    const text = this.newStep.value().trim();
    if (!text || this.openId == null) return;
    this.newStep.set_value("");
    this.change(args.addStep(this.openId, text), cx, (c) => ({ ...c, checklist: [...c.checklist, { text, done: false }] }), this.openId);
  }

  startAdding(column, cx) {
    this.finishEdit(cx);
    this.stopAdding();
    const state = InputState.new({ placeholder: column === "ideas" ? "What is the idea?" : "What needs to be done?" });
    // Adds the card with its images. The field stays open for the next one, and gets all of it back if that failed.
    const add = (title, column, cx, saved) => {
      const adding = this.adding, batch = adding.batch;
      state.set_value("");
      adding.batch = newBatch();
      const command = args.add(title, column);
      this.change(batch.used ? async (space) => attach(space, await change(space, command), batch) : command, cx, null, null, () => {
        if (this.adding !== adding || state.value() || adding.batch.used) return dropBatch(batch);
        state.set_value(title);
        adding.batch = batch;
      }, saved);
    };
    state.on("submit", (_e, cx) => {
      const title = state.value().trim();
      if (title) add(title, column, cx);
    });
    state.on("paste_other", (_e, cx) => pasteInto(this.adding.batch, cx));
    // The button in the field of a new idea: the card is made and started at once.
    const quick = (cx) => {
      const title = state.value().trim();
      if (!title) return state.focus();
      add(title, "ideas", cx, (card, cx) => {
        if (!this.card(card.id)) this.board = { ...this.board, cards: [...this.board.cards, card] };
        this.justDo(card.id, cx);
      });
      state.focus();
    };
    this.adding = { column, state, quick, batch: newBatch() };
    state.focus();
    cx.notify();
  }

  stopAdding() {
    this.adding?.state.release();
    if (this.adding) dropBatch(this.adding.batch);
    this.adding = null;
  }

  // Images for a card: the clipboard's, or files.
  pasteImage(id, cx) {
    this.giveImages(id, cx, (batch) => pasteInto(batch, cx));
  }

  dropImages(id, paths, cx) {
    this.giveImages(id, cx, (batch) => dropInto(batch, paths, cx));
  }

  giveImages(id, cx, take) {
    const card = this.card(id);
    if (!card) return;
    const batch = newBatch(), count = (n) => this.attaching.set(id, (this.attaching.get(id) ?? 0) + n);
    take(batch);
    count(1);
    this.change(async (space) => {
      try { return await attach(space, card, batch); } finally { count(-1); }
    }, cx);
  }

  removeImage(card, file, cx) {
    this.change(args.removeImage(card.id, file), cx, (c) => ({ ...c, images: c.images.filter((x) => x.file !== file) }), card.id);
  }

  openCard(id, cx, focus = true) {
    this.finishEdit(cx);
    this.newStep.set_value("");
    this.deleting = this.linking = this.needing = this.choosing = false;
    this.taking = null;
    this.openId = id;
    if (focus) this.handle.focus();
    cx.notify();
  }

  // ------------------------------------------------------------------------ editing in the panel

  typing() {
    return !!(this.needing || this.edit || this.adding || this.note || this.ask || this.setup || this.github || this.accepting || this.sessionsDlg || this.viewing);
  }

  editing(key) {
    return this.edit?.key === key;
  }

  startEdit(key, value, cx, long = false) {
    this.finishEdit(cx);
    const state = long ? textArea({ value }, [5, 18], (cx, text) => this.finishEdit(cx, text)) : InputState.new({ value });
    if (!long) state.on("submit", (_e, cx) => this.finishEdit(cx));
    this.edit = { key, state, from: value, id: this.openId };
    state.on("paste_other", (_e, cx) => this.pasteImage(this.edit?.id, cx));
    state.focus();
    cx.notify();
  }

  cancelEdit(cx) {
    this.edit?.state.release();
    this.edit = null;
    this.handle.focus();
    cx.notify();
  }

  finishEdit(cx, text = this.edit?.state.value()) {
    const e = this.edit;
    if (!e) return;
    const value = text.trim();
    this.cancelEdit(cx);
    if (value === e.from.trim() || (!value && e.key !== "desc" && e.key !== "project")) return;
    // What was edited may have changed since, by an agent: that is never overwritten.
    const card = this.card(e.id);
    const lost = () => {
      cx.write_to_clipboard(value);
      notify({ title: `Kanban #${e.id}`, body: "That text changed, or went, while you edited it, so yours wasn't saved. Yours is on the clipboard.", level: "error" });
    };
    if (e.key.startsWith("step-")) {
      const steps = card?.checklist ?? [], same = steps.flatMap((s, i) => (s.text === e.from ? [i + 1] : []));
      const n = same.includes(Number(e.key.slice(5))) ? Number(e.key.slice(5)) : same.length === 1 ? same[0] : null; // it can have moved
      if (n === null) return lost();
      this.change(args.editStep(e.id, n, value), cx,
        (c) => ({ ...c, checklist: c.checklist.map((s, i) => (i === n - 1 ? { ...s, text: value } : s)) }), e.id);
    } else if (e.key === "folder") { // one more that a secure card copies
      this.change(args.folder(e.id, value), cx, (c) => ({ ...c, folders: [...(c.folders ?? []).filter((f) => f !== value), value] }), e.id);
    } else {
      const name = { title: "title", desc: "description", project: "project" }[e.key];
      if (!card || (card[name] ?? "").trim() !== e.from.trim()) return lost();
      this.change(args.edit(e.id, e.key, value), cx, (c) => ({ ...c, [name]: value || (name === "project" ? null : "") }), e.id);
    }
  }

  // Folders to offer as a card's project: where this space's terminals are, and other cards' projects.
  folders() {
    const tabs = new Set(this.space?.tabs.map((tab) => tab.id));
    const chats = new Set(this.board?.cards.map((c) => c.chat?.cwd)); // the empty folder of the chats in issues
    const open = panes().filter((p) => tabs.has(p.tab) && !chats.has(p.cwd)).map((p) => p.cwd);
    const used = this.board?.cards.map((c) => c.project) ?? [];
    return [...new Set([...open, ...used])].filter(Boolean).slice(0, 8);
  }

  shortPath(path) {
    return !this.space?.machine && path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path;
  }

  // ------------------------------------------------------------------------------------- dragging

  dragMove(e, cx) {
    const d = this.drag;
    if (!d) return;
    if (e.pressed_button !== "left") { // released outside the window
      this.drag = null;
      return cx.notify();
    }
    if (!d.live && Math.hypot(e.position.x - d.x, e.position.y - d.y) < DRAG_FROM) return;
    if (!d.live) this.finishEdit(cx);
    d.live = true;
    d.at = { x: e.local_position.x / zoom(), y: e.local_position.y / zoom() };
    cx.notify();
  }

  dragOver(column, before, cx) {
    if (!this.drag?.live) return;
    cx.stop_propagation(); // a card answers before the column it is in
    const over = this.drag.over;
    if (over?.column === column && over.before === before) return;
    this.drag.over = { column, before };
    cx.notify();
  }

  dragEnd(cx) {
    const d = this.drag;
    this.drag = null;
    if (!d?.live) return;
    this.dragged = true;
    if (d.over) this.move(d.id, d.over.column, d.over.before, cx);
    cx.notify();
  }

  // ------------------------------------------------------------------------------------- keyboard

  key(e, cx) {
    if (e.key === "escape") {
      if (this.drag) this.drag = null;
      else if (this.viewing) this.viewing = null;
      else if (this.sessionsDlg) { this.sessionsDlg = null; this.handle.focus(); }
      else if (this.setup || this.ask || this.accepting) this.closeDialog(cx);
      else if (this.github) closeGitHub(this, cx);
      else if (this.note) this.finishNote(cx, false);
      else if (this.edit) this.cancelEdit(cx);
      else if (this.needing) this.searchNeeds(false, cx);
      else if (this.adding) { this.stopAdding(); this.handle.focus(); }
      else if (this.query) { this.search.set_value(""); this.query = ""; this.handle.focus(); }
      else if (this.openId != null) this.openCard(null, cx);
      else return;
    } else if (this.handle.is_focused() && !this.typing() && e.keystroke === "n") {
      this.startAdding("ideas", cx);
    } else if (this.handle.is_focused() && !this.typing() && e.keystroke === "/") {
      this.search.focus();
    } else if (this.handle.is_focused() && !this.typing() && this.openId != null && /^(ctrl|cmd)-v$/.test(e.keystroke) && !cx.read_from_clipboard()) {
      this.pasteImage(this.openId, cx);
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  // -------------------------------------------------------------------------------------- drawing

  render() {
    if (this.part) return this.part.render();
    if (this.launcher) return div();
    const t = theme();
    const open = this.openId != null ? this.card(this.openId) : null;
    const wide = this.width / zoom();
    const { panel, columns, labels, name } = fit(wide, !!open);
    return v_flex().id("kanban").track_focus(this.handle).relative().size_full().min_h(0).bg(t.background).text_size(13).text_color(t.foreground)
      .on_size_change((size, cx) => { this.width = size.width; keepWidth(this); cx.notify(); })
      .on_key_down((e, cx) => this.key(e, cx))
      .when(!!this.drag, (el) => el
        .on_window_mouse_move((e, cx) => this.dragMove(e, cx))
        .on_window_mouse_up("left", (_e, cx) => this.dragEnd(cx)))
      .child(this.header(t, labels, name))
      .child(
        h_flex().flex_1().min_h(0).items_stretch()
          .when(columns, (el) => el.child(this.error || !this.board ? this.message(t) : this.columns(t, wide - panel)))
          .when(!!open, (el) => el.child(detail(this, t, open, panel))),
      )
      .when(!!this.drag?.live, (el) => el.child(this.ghost(t)))
      .when(this.soon.length > 0, (el) => el.child(this.undoBar(t)))
      .when(!!this.note, (el) => el.child(this.noteDialog(t)))
      .when(!!this.ask, (el) => el.child(startDialog(this, t)))
      .when(!!this.accepting, (el) => el.child(this.acceptDialog(t)))
      .when(this.setup, (el) => el.child(setupDialog(this, t)))
      .when(!!this.github, (el) => el.child(githubDialog(this, t)))
      .when(!!this.sessionsDlg, (el) => el.child(sessionsDialog(this, t)))
      .when(!!this.viewing, (el) => el.child(viewer(this, t)));
  }

  // In a narrow board the buttons have only their icons.
  header(t, labels, name) {
    const text = (label) => (labels ? { label } : { tip: label });
    return h_flex().flex_none().h(48).px(14).gap(10).items_center().border_b_1().border_color(t.border)
      .child(icon("board", 16, t.accent))
      .child(div().text_size(14).font_semibold().child("Kanban"))
      .when(name, (el) => el.child(div().min_w(0).text_color(t.muted).truncate().child(this.space?.name ?? "")))
      .when(!!this.space?.machine, (el) => el.child(div().text_size(11).text_color(t.dim).child(`on ${this.space.machine}`)))
      .child(div().flex_1())
      .child(field(t).h(30).w(220).min_w(70).child(icon("search", 13, t.dim)).child(Input.new(this.search).flex_1().h_full().ml(6)))
      .when(!!this.board, (el) => el.child(this.githubButton(t, labels)))
      .child(button(t, { id: "kb-sessions", ...text("Sessions"), name: "sliders", run: (cx) => this.openSetup(cx) }))
      .child(button(t, { id: "kb-new", ...text("New idea"), name: "plus", run: (cx) => this.startAdding("ideas", cx) }))
      .when(!!this.board, (el) => el.child(this.agentButton(t, labels)));
  }

  // The linked repos. It is coloured when one of them can't be read.
  githubButton(t, labels) {
    const failed = (this.board.github?.links ?? []).filter((l) => l.error);
    return button(t, { id: "kb-github", name: "issue", label: labels ? "GitHub" : undefined, on: failed.length > 0, color: failed.length ? t.blocked : t.muted,
      tip: failed.length ? `${failed[0].repo}: ${failed[0].error}` : "Issues of GitHub repos as cards in Ideas", run: (cx) => openGitHub(this, cx) });
  }

  // Shows and hides the Kanban agent. While it is out of sight the button says how it is doing.
  agentButton(t, labels) {
    const { where, state } = this.chat();
    const away = (where === "hidden" || where === "elsewhere") && state !== "idle" ? STATES[state] : null;
    const says = this.chatBusy && (where === "none" || where === "closed") ? "Starting" : away?.text;
    const tip = { none: "Open the Kanban agent: a Claude chat beside the board", closed: "Open the Kanban agent again, in the same conversation",
      hidden: "Show the Kanban agent", beside: "Hide the Kanban agent; it keeps running", elsewhere: "Go to the Kanban agent" }[where];
    return button(t, { id: "kb-agent", name: "chat", label: labels ? (says ? `Agent · ${says}` : "Agent") : undefined, tip: says && !labels ? `${tip} (${says})` : tip,
      on: where === "beside" || !!away, color: away ? away.color(t) : where === "beside" ? t.accent : t.muted, run: (cx) => this.toggleAgent(cx) });
  }

  message(t) {
    const text = this.error ?? (this.space ? "" : "Open a space to see its board.");
    return v_flex().flex_1().items_center().justify_center()
      .child(div().max_w(460).text_center().whitespace_normal().text_color(this.error ? t.blocked : t.dim).child(text));
  }

  columns(t, width) {
    const narrow = width < COLUMNS.length * (COLUMN_MIN + GAP) + GAP;
    return h_flex().id("kb-columns").flex_1().min_w(0).min_h(0).p(GAP).gap(GAP).items_stretch().overflow_x_scroll()
      .children(COLUMNS.map((c) => this.column(t, c, narrow)));
  }

  column(t, column, narrow) {
    const color = column.color(t);
    const { cards, hidden } = columnCards(this.board.cards, column.id, { query: this.query, all: this.allDone });
    const over = this.drag?.live && this.drag.over?.column === column.id ? this.drag.over : null;
    const adding = this.adding?.column === column.id;
    const onOver = (_e, cx) => this.dragOver(column.id, null, cx);

    if (narrow && !cards.length && !hidden && !over && !adding && column.id !== "ideas" && column.id !== "tasks") {
      return v_flex().id(`kb-col-${column.id}`).w(STRIP).flex_none().pt(12).gap(8).items_center().rounded(10).border_1().border_color(t.border)
        .on_mouse_move(onOver).tooltip(`${column.name}: ${column.empty}`)
        .child(icon(column.id, 15, color)).child(div().text_size(11).text_color(t.dim).child("0"));
    }

    return v_flex().id(`kb-col-${column.id}`).flex_1().min_w(COLUMN_MIN).min_h(0).rounded(10).border_1().bg(t.surface)
      .border_color(over ? color : t.border)
      .on_mouse_move(onOver)
      .child(
        h_flex().id(`kb-head-${column.id}`).flex_none().h(40).pl(12).pr(8).gap(8).items_center().border_b_1().border_color(t.border)
          .on_mouse_move((_e, cx) => this.dragOver(column.id, cards.find((c) => c.id !== this.drag?.id)?.id ?? null, cx))
          .child(icon(column.id, 15, color))
          .child(div().font_semibold().child(column.name))
          .child(div().px(6).rounded(5).text_size(11).bg(tint(color, "22")).text_color(color).child(String(cards.length)))
          .child(div().flex_1())
          .when(column.id === "ideas" || column.id === "tasks", (el) => el.child(
            iconButton(t, { id: `kb-add-${column.id}`, name: "plus", tip: `Add to ${column.name}`, run: (cx) => this.startAdding(column.id, cx) }))),
      )
      .child(
        v_flex().id(`kb-list-${column.id}`).flex_1().min_h(0).overflow_y_scroll().p(8)
          .when(adding, (el) => el.child(
            v_flex().id("kb-adding").mb(8).gap(6).flex_none().on_drop(({ paths }, cx) => dropInto(this.adding?.batch, paths, cx))
              .child(field(t).h(34).border_color(t.accent).child(Input.new(this.adding.state).flex_1().h_full()))
              .children(thumbs(this, t, this.adding.batch))
              .when(column.id === "ideas", (el) => el.child(h_flex().justify_end().child(button(t, { id: "kb-add-quick", label: "Just do it", name: "bolt", color: t.working,
                tip: "Add it, and let Claude do it at once, up to Review", run: (cx) => this.adding?.quick(cx) }))))))
          .children(cards.map((c) => this.slot(t, c, cards, color, over)))
          .when(!!over && over.before == null, (el) => el.child(div().h(2).flex_none().rounded(1).bg(color)))
          .when(!cards.length && !adding && !over, (el) => el.child(
            div().px(6).py(10).text_size(12).text_color(t.dim).whitespace_normal().child(this.query ? "No matching cards" : hidden ? "Nothing recent" : column.empty)))
          .when(hidden > 0, (el) => el.child(button(t, { id: "kb-older", label: `Show ${hidden} older`, run: (cx) => { this.allDone = true; cx.notify(); } })))
          .when(column.id === "done" && this.allDone && !this.query, (el) => el.child(
            button(t, { id: "kb-recent", label: `Only the last ${DONE_DAYS} days`, run: (cx) => { this.allDone = false; cx.notify(); } }))),
      );
  }

  // A card with the gap below it, so the pointer is always over some card while dragging.
  slot(t, card, cards, color, over) {
    return div().id(`kb-slot-${card.id}`).relative().flex_none().pb(8)
      .on_mouse_move((e, cx) => this.drag?.live && this.dragOver(card.column,
        dropBefore(cards, card.id, e.local_position.y > e.bounds.height / 2, this.drag.id), cx))
      .when(over?.before === card.id, (el) => el.child(div().absolute().top(-5).left(0).right(0).h(2).rounded(1).bg(color)))
      .child(this.tile(t, card, color));
  }

  tile(t, card, color) {
    const p = progress(card);
    const open = this.openId === card.id;
    const session = card.column === "done" ? null : this.sessionState(card);
    const note = noteOf(card), needs = needsLine(this.board.cards, card, this.space?.folder);
    const noteColor = card.column === "stuck" || card.unsure ? t.blocked : card.column === "review" ? t.muted : t.working;
    return v_flex().id(`kb-card-${card.id}`).p(10).gap(7).rounded(8).border_1().cursor_pointer()
      .border_color(open ? t.accent : t.border).bg(open ? t.selected : t.background).hover((s) => s.bg(open ? t.selected : t.hover))
      .when(this.drag?.live && this.drag.id === card.id, (el) => el.opacity(0.35))
      .on_mouse_down("left", (e, cx) => {
        this.dragged = false;
        this.drag = { id: card.id, x: e.position.x, y: e.position.y, live: false, at: null, over: null };
        cx.notify();
      })
      .on_click((_e, cx) => { if (!this.dragged && !this.drag?.live) this.openCard(open ? null : card.id, cx); })
      .child(
        h_flex().gap(8).items_center().text_size(11).text_color(t.dim)
          .child(div().flex_none().font_semibold().child(`#${card.id}`))
          .when(!!card.project, (el) => el.child(div().flex_1().min_w(0).truncate().child(folderName(card.project))))
          .when(card.createdBy !== "you" && !card.issue, (el) => el.child(div().flex_none().child("by an agent")))
          .when(!card.project, (el) => el.child(div().flex_1()))
          .when(card.images?.length > 0, (el) => el.child(h_flex().flex_none().gap(3).items_center().child(icon("image", 12, t.dim)).child(String(card.images.length))))
          .children(secureMark(this, t, card))
          .when(canQuick(card, session, this.board.github?.links), (el) => el.child(
            iconButton(t, { id: `kb-quick-${card.id}`, name: "bolt", size: 13, tip: "Just do it: Claude looks into it and does it, up to Review", run: (cx) => this.justDo(card.id, cx) })))
          .when(card.column === "ideas" && !session, (el) => el.child(
            iconButton(t, { id: `kb-plan-${card.id}`, name: "chat", size: 13, tip: `Plan with Claude (${setupText(setupOf("plan"))})`, run: (cx) => this.give(card.id, { kind: "new" }, cx) }))),
      )
      .child(div().whitespace_normal().child(card.title))
      .when(!!card.issue, (el) => el.child(this.issueLine(t, card)))
      .when(!!card.work?.branch, (el) => el.child(div().text_size(11).text_color(t.dim).truncate().child(workLine(card.work))))
      .when(p.total > 0, (el) => el.child(
        h_flex().gap(8).items_center().child(bar(t, p, color)).child(div().text_size(11).text_color(t.dim).child(`${p.done}/${p.total}`))))
      .when(!!needs, (el) => el.child(h_flex().gap(6).items_center().text_size(12).text_color(needs.strong ? t.working : t.dim)
        .child(icon("wait", 12, needs.strong ? t.working : t.dim)).child(div().flex_1().min_w(0).truncate().child(needs.text))
        .when(!!card.queued && !card.queued.starting && !card.queued.now, (el) => el.child(button(t, { id: `kb-now-${card.id}`, label: "Start now", run: (cx) => this.startNow(card.id, cx) })))))
      .when(!!note && card.column !== "done", (el) => el.child(div().text_size(12).truncate().text_color(noteColor).child(note.split("\n")[0])))
      .children(card.column === "done" ? [] : this.sessionChips(t, card, session))
      .when(card.column === "review", (el) => el.child(h_flex().gap(6).children(this.verdict(t, card, "card"))))
      .when(card.column === "done", (el) => el.child(h_flex().gap(6).flex_wrap()
        .when(canDeleteSessions(card, this.board.cards), (el) => el.child(button(t, {
          id: `kb-delete-sessions-${card.id}`, label: "Delete sessions", name: "trash", color: t.blocked,
          run: (cx) => this.openSessions(card, false, cx),
        })))
        .child(button(t, {
          id: `kb-delete-card-${card.id}`, label: "Delete card", name: "trash", color: t.blocked,
          run: (cx) => (hasSessions(card) ? this.openSessions(card, true, cx) : this.remove(card, cx)),
        }))));
  }

  // The issue a card comes from, what changed there, and how the chat in its comments is doing.
  issueLine(t, card) {
    const chat = chatSays(card, this.chatState(card));
    return v_flex().gap(4).text_size(11)
      .child(h_flex().gap(6).items_center().text_color(t.dim).child(icon("issue", 12, t.dim))
        .child(div().flex_1().min_w(0).truncate().child(`${issueName(card).split("/")[1]} by @${card.issue.author}`)))
      .children([...issueNotes(card).map((n) => ({ ...n, name: "issue" })), ...(chat ? [{ ...chat, name: "chat" }] : [])].map(({ name, text, color }) =>
        h_flex().gap(6).items_center().text_color(color(t)).child(icon(name, 12, color(t))).child(div().flex_1().min_w(0).truncate().child(text))));
  }

  // How the card's main session is doing, and how many helpers it has; a click goes to the session. A
  // helper that needs the user is named instead of the number, and a click goes to it.
  sessionChips(t, card, state) {
    const { count, blocked } = helpersNow(card, (link) => this.linkState(link));
    const main = !!state && (state !== "closed" || (card.column === "ideas" && !!card.unsure));
    if (!main && !count) return [];
    const chip = (id, tip, color, link, children) =>
      h_flex().id(`kb-${id}-${card.id}`).gap(6).items_center().text_color(color).hover((s) => s.opacity(0.75)).tooltip(tip)
        .when(!!link, (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.goToSession(link); }))
        .children(children);
    const chips = [], many = `${count} ${count === 1 ? "helper" : "helpers"}`, short = main ? `+${count}` : many;
    if (main) {
      const { text, color } = stateOn(card, state);
      chips.push(chip("session", "Go to its main session", color(t), card.session, [icon("chat", 12, color(t)), text]));
    }
    if (blocked) chips.push(chip("helper", `${blocked.name ?? "A helper"} needs you. Go to it`, t.blocked, blocked, [`${short} · Needs you`]));
    else if (count) chips.push(chip("helpers", many, t.dim, null, [short]));
    return [h_flex().gap(8).items_center().text_size(11).children(chips)];
  }

  // The two answers to a card in Review.
  verdict(t, card, where) {
    if (this.merging.has(`${this.space?.id} ${card.id}`)) return [div().text_size(12).text_color(t.working).child(card.secure ? "Accepting: bringing the work back" : "Accepting: merging and pushing")];
    return [
      ...(acceptAfter(this.board.cards, card) ? [] : [button(t, { id: `kb-accept-${where}-${card.id}`, label: "Accept", name: "check", solid: true, run: (cx) => this.move(card.id, "done", null, cx) })]),
      button(t, { id: `kb-back-${where}-${card.id}`, label: "Send back", name: "back", run: (cx) => this.move(card.id, "tasks", null, cx) }),
    ];
  }

  ghost(t) {
    const card = this.card(this.drag.id);
    if (!card || !this.drag.at) return div();
    return v_flex().absolute().left(this.drag.at.x + 12).top(this.drag.at.y + 10).w(230).p(10).gap(4).rounded(8).border_1().border_color(t.accent)
      .bg(t.popover).shadow_lg()
      .child(div().text_size(11).text_color(t.dim).child(`#${card.id}`))
      .child(div().truncate().child(card.title));
  }

  // The card has no branch written on it, so the command can't tell whether its work is merged.
  acceptDialog(t) {
    const card = this.card(this.accepting.id);
    if (!card) return div();
    return dialog(t, "kb-accept", 500, [
      v_flex().gap(2).child(div().text_size(15).font_semibold().child("Is the work merged?"))
        .child(div().text_color(t.muted).truncate().child(`#${card.id} ${card.title}`)),
      div().whitespace_normal().text_color(t.muted).child(
        `No branch is written on this card, so the board can't check whether its work is merged and pushed. `
        + `Claude can look for the work and merge it, or the card can be accepted as it is.`),
      h_flex().gap(8).items_center()
        .child(button(t, { id: "kb-accept-check", label: "Let Claude check", name: "chat", solid: true, run: (cx) => this.accept(card.id, cx, "check") }))
        .child(button(t, { id: "kb-accept-just", label: "Just accept", name: "check", run: (cx) => this.accept(card.id, cx, "just") }))
        .child(div().flex_1())
        .child(button(t, { id: "kb-accept-cancel", label: "Cancel", run: (cx) => this.closeDialog(cx) })),
    ]);
  }

  noteDialog(t) {
    const { kind, id, column, state } = this.note;
    const card = this.card(id);
    const stuck = kind === "stuck";
    return dialog(t, "kb-note", 460, [
      div().text_size(15).font_semibold().whitespace_normal().child(stuck ? "Why is it stuck?" : `Send back to ${columnName(column)}`),
      div().text_color(t.muted).truncate().child(`#${id} ${card?.title ?? ""}`),
      field(t).flex_none().py(7).border_color(t.accent).child(Textarea.new(state).flex_1()),
      h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(11).text_color(t.dim).child("Ctrl-Enter to confirm"))
        .child(button(t, { id: "kb-note-cancel", label: "Cancel", run: (cx) => this.finishNote(cx, false) }))
        .child(button(t, { id: "kb-note-go", label: stuck ? "Move to Stuck" : "Send back", solid: true, run: (cx) => this.finishNote(cx, true) })),
    ]);
  }

  // Cards that start in a moment, to take the move back.
  undoBar(t) {
    return v_flex().absolute().bottom(18).left(0).right(0).gap(6).items_center().children(this.soon.map((s) =>
      h_flex().id(`kb-soon-${s.id}`).pl(14).pr(8).h(42).gap(12).items_center().rounded(10).border_1().border_color(t.working).bg(t.popover).shadow_lg()
        .child(icon("executing", 15, t.working))
        .child(div().max_w(420).truncate().child(`Starting #${s.id} ${this.card(s.id)?.title ?? ""}`))
        .child(div().flex_none().text_color(t.dim).child(s.how.kind === "quick" ? "Claude looks into it first" : s.how.kind === "new" ? "in a new session" : "in its session"))
        .child(button(t, { id: `kb-undo-${s.id}`, label: "Undo", name: "back", run: (cx) => this.undoStart(s, cx) }))));
  }
}
