// What the Kanban agent asks for that only Herdr can do: opening and ending the sessions of cards. The
// `kanban` command leaves a request on the space's machine and waits; here it is taken (`kanban board
// serve`), carried out as the board's buttons do, and answered (`kanban board answer`).

import { spaces, machines, agents, terminals, checking } from "herdr";
import { args, localId, canPlan, keyOf, STATES, columnName, sessionState, sameFolder, startAs, mergeHow, mergesElsewhere, refusal, placeOf, ticksAtFirst, setupText, unmet, waitText, quickPending } from "./board.js";
import { kanban, runOn, change, acceptCard } from "./store.js";
import { giveSession, isRepository, setupFor, setupOf, quickSetup, saveSetup } from "./session.js";
import { loadSessions, rowState, eraseTicked } from "./sessions.js";

const WAIT = 12;          // seconds the command waits for a request, on a machine with a Kanban agent
const LOST = 40_000;      // a look that didn't come back: the view that ran it was closed
const WITHOUT = 20_000;   // between looks at a machine without a Kanban agent (TAKEN_IN in the command is longer)
const FAILED = 60_000;    // after an error: no command there, or an older one

const looks = new Map(); // machine -> { from, next }: when a look began, null when none runs; when the next is due

// A board changed on a machine: it may have a Kanban agent now.
export const lookAgain = (machine) => { const l = looks.get(machine ?? null); if (l) l.next = 0; };

// Called by every view that runs, over and over: one of them looks for all.
export function serveRequests(cx) {
  if (checking()) return;
  for (const { name, layout } of machines()) {
    const machine = name ?? null, l = looks.get(machine) ?? { from: null, next: 0 };
    if (layout === "unavailable" || (l.from ? Date.now() - l.from < LOST : Date.now() < l.next)) continue;
    const mine = spaces().filter((s) => (s.machine ?? null) === machine).map(localId);
    if (!mine.length) continue;
    const look = { from: Date.now(), next: 0 };
    looks.set(machine, look);
    cx.spawn(async (cx) => {
      try {
        const { request, agent } = await runOn(machine, ["serve", `--wait=${WAIT}`, ...mine], (WAIT + 15) * 1000);
        if (request) cx.spawn(async (cx) => carryOut(machine, request, cx)); // the next one doesn't wait for it
        else if (!agent) look.next = Date.now() + WITHOUT;
      } catch {
        look.next = Date.now() + FAILED;
      }
      look.from = null;
    });
  }
}

async function carryOut(machine, request, cx) {
  let answer;
  try {
    const space = spaces().find((s) => (s.machine ?? null) === machine && localId(s) === request.space);
    if (!space) throw refusal("no-space", "This space isn't open in Herdr.");
    answer = { text: await ACTIONS[request.action](space, request.card, request.options ?? {}, cx) };
  } catch (e) {
    answer = { error: { code: e?.code ?? "failed", message: e?.message ?? String(e) } };
  }
  await runOn(machine, ["answer", request.id, `--data=${JSON.stringify(answer)}`]);
}

const read = (space, id) => kanban(space, ["show", String(id)]);
const stateOf = (space, card) => sessionState(card, space, agents(), terminals());
const opened = (how, card) => (how.kind === "new" ? `in a new session (${setupText(setupFor(card))})` : "in its own session");

const ACTIONS = {
  // From the board on the phone (collie/kanban): the Sessions settings, which only Herdr can write.
  async setup(space, _id, { kind, setup }) {
    if (!["plan", "work", "quick", "agent"].includes(kind)) throw refusal("no-kind", `No sessions of the kind ${kind}.`);
    saveSetup(kind, setup);
    return `Saved the ${kind} settings.`;
  },

  async plan(space, id, { fresh }, cx) {
    const card = await read(space, id), state = stateOf(space, card);
    if (!canPlan(card)) throw refusal("wrong-column", `Card #${id} is in ${columnName(card.column)}; only cards in Ideas and Tasks are planned.`);
    if (!fresh && state && state !== "closed") {
      throw refusal("running", `Card #${id} already has an open session (${STATES[state].text}). The user can go on in it, or add --new for another one in its place.`);
    }
    const how = { kind: !fresh && card.session?.id ? "own" : "new" };
    await giveSession(space, card, how, cx);
    return `Planning #${id} ${opened(how, card)}. The user goes on in that tab.`;
  },

  async start(space, id, options, cx) {
    const { cards } = await kanban(space, ["ls"]);
    const card = cards.find((c) => c.id === id);
    if (!card) throw refusal("no-card", `there is no card #${id} on this board`);
    const busy = sameFolder(cards, card);
    const repo = !!(busy || options.worktree) && await isRepository(space, card.project);
    const pending = card.column !== "executing" && quickPending(card); // the command starts it again
    const how = pending || !options.now && card.column !== "done" && card.column !== "executing" && unmet(cards, card).length ? null
      : startAs(card, stateOf(space, card), busy, repo, options);
    const back = card.column === "executing" ? null : placeOf(cards, card);
    const move = (...a) => change(space, [...args.move(...a), "--by=agent"]);
    const queue = !pending && !options.now && unmet(cards, card).length > 0;
    const now = back ? await move(id, "executing", null, options.note ?? "", false, { queue, now: !!options.now, setup: setupOf("work") }) : card;
    if (now.queued) {
      return `Card #${id} is in Executing. ${waitText(cards.map((c) => (c.id === id ? now : c)), now, space.folder)}; its work starts by itself then. To start it anyway: kanban board start ${id} --now`;
    }
    try {
      await giveSession(space, now, how, cx);
    } catch (e) {
      if (!back || (await read(space, id)).column !== "executing") throw e;
      await move(id, back.column, back.before, back.note, true);
      throw refusal(e.code ?? "failed", `${e.message} Card #${id} is back in ${columnName(back.column)}.`);
    }
    return `Card #${id} is in Executing and being worked on ${opened(how, now)}.`;
  },

  // The command starts both sessions of it.
  async "just-do"(space, id) {
    const { cards } = await kanban(space, ["ls"]);
    const card = cards.find((c) => c.id === id);
    if (!card) throw refusal("no-card", `there is no card #${id} on this board`);
    if (card.column !== "ideas") throw refusal("wrong-column", `Card #${id} is in ${columnName(card.column)}; "Just do it" is for cards in Ideas.`);
    const now = await change(space, [...args.move(id, "executing", null, "", false, { quick: true, setup: quickSetup() }), "--by=agent"]);
    return `Card #${id} is in Executing. ${waitText(cards.map((c) => (c.id === id ? now : c)), now, space.folder)}: a session looks into it (${setupText(setupOf("quick"))}). `
      + "If it is simple another one does the work, up to Review; if not, the card comes back to Ideas with the reason.";
  },

  async resume(space, id, _options, cx) {
    const card = await read(space, id), state = stateOf(space, card);
    if (card.column === "done") throw refusal("wrong-column", `Card #${id} is Done.`);
    if (state && state !== "closed") throw refusal("running", `The session of card #${id} is already open (${STATES[state].text}).`);
    if (!card.session?.id) throw refusal("no-session", `Card #${id} has no session to resume.`);
    await giveSession(space, card, { kind: "own" }, cx);
    if (card.column === "executing" && mergesElsewhere(card)) {
      return `The session of card #${id} sits in a worktree, where it can't merge the accepted work. A new session does it (${setupText(setupFor(card))}).`;
    }
    return `Resumed the session of card #${id}.`;
  },

  async accept(space, id, { mode }, cx) {
    let card;
    try { card = await acceptCard(space, id, mode, "agent"); } catch (e) {
      if (e.code !== "no-branch") throw e;
      throw refusal("choose", `Card #${id} has no branch written on it, so it isn't known whether its work is merged. Choose: `
        + "--check (a session looks for the work and merges it) or --just (Done, as it is).");
    }
    if (card.column === "done") return `Accepted: card #${id} is Done.`;
    const how = mergeHow(card);
    try { await giveSession(space, card, how, cx); } catch (e) {
      throw refusal("no-session", `Card #${id} is accepted and back in Executing to be merged (${card.merging ?? card.redo}), but no session was told: ${e.message} `
        + `Then: kanban board start ${id}`);
    }
    return `Accepted, but not finished: ${card.merging ?? card.redo}. Card #${id} is back in Executing, where the work is merged ${opened(how, card)}.`;
  },

  // Only for a card in Done: elsewhere only the card goes, and the command does that alone.
  async rm(space, id, _options, cx) {
    const card = await read(space, id), rows = await loadSessions(space, card);
    const ticked = ticksAtFirst(card, rows, (r) => rowState({ space }, r));
    const { erased, failed } = await eraseTicked(space, card, rows, ticked, cx);
    if (failed.length) {
      throw refusal("not-erased", `Card #${id} is not deleted, because these sessions couldn't be: ${failed.map((f) => `${f.session} (${f.reason})`).join("; ")}`);
    }
    await change(space, args.remove(id));
    const kept = rows.filter((r) => !ticked.has(keyOf(r))).length;
    return `Deleted #${id}: ${card.title}. Erased sessions: ${erased.length}${kept ? `, kept: ${kept}` : ""}.`;
  },
};
