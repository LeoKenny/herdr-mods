// The Claude session of a card: started, resumed or linked in the card's space, and told what to do.
// The link is what makes `kanban` answer with the card in that session.

import { randomUUID } from "crypto";
import { run, exec, home, agents, terminals, panes, shared, setShared } from "herdr";
import { args, address, sessionState, sendCheck, hcError, awaitSend, canPlan, tabName, planTask, workTask, lookTask, looking, claudeArgv, setupFrom, withSetup, forCard, quickSetups, setupText, worktreeName, mergesElsewhere, misplaced } from "./board.js";
import { kanban } from "./store.js";

const APPEAR = 15_000; // how long a new terminal, or the agent in it, may take on a slow machine
const HELD = 3_000;    // a send that takes longer is held for the user's typing; one takes about a second
const SETUPS = "kanban.setup";

// The user's setups: `plan` for planning sessions, `work` for the work, `quick` for the first session of
// "Just do it", `agent` for the Kanban agent.
export const setupOf = (kind) => setupFrom(shared(SETUPS), kind);
export const saveSetup = (kind, setup) => setShared(SETUPS, withSetup(shared(SETUPS), kind, setup));
export const quickSetup = () => quickSetups(setupOf("quick"), setupOf("work"));
// How the work of a card starts, and any session of it in the column it is in.
export const workSetup = (card) => forCard(card.quick ? quickSetup().work : setupOf("work"), card);
export const setupFor = (card) => (canPlan(card) ? setupOf("plan") : looking(card) ? setupOf("quick") : workSetup(card));

export const folderOf = (space, card) => card.project || space.folder || (space.machine ? null : home());

// Whether a worktree can be made of a folder: a git repository that has a commit.
export async function isRepository(space, folder) {
  try {
    return !!(await exec("git", ["-C", folder, "rev-parse", "--verify", "--quiet", "HEAD"], { on: space.machine })).stdout.trim();
  } catch { return false; }
}

// The first of some folders that is there, on the card's machine; null when none is. A conversation is
// found by its id from any folder (checked with Claude Code 2.1.355), so a session whose worktree was
// removed resumes in the card's folder.
export async function firstFolder(space, folders) {
  for (const folder of folders) {
    if (!folder) continue;
    try {
      if ((await exec("test", ["-d", folder], { on: space.machine })).code === 0) return folder;
    } catch {}
  }
  return null;
}

// Gives a card its session. `how`:
//   { kind: "new" }                a new conversation; work in a git repository gets a worktree of its own,
//                                  except to merge accepted work: that is done from the main checkout
//   { kind: "own", worktree }      the one it has: told to go on (`worktree`: in one that it makes), or resumed if it is closed
//   { kind: "link", agent, take }  a running one; `take` it from the card it has
//   { kind: "helper", agent, take }  the same, but beside the main session; it isn't told
// A card in Ideas or Tasks gets planned, one in Executing worked on, others only get the session.
// `held(on)` hears when hc holds the message to a running session while the user types there.
export async function giveSession(space, card, how, cx, held = () => {}) {
  if (how.kind === "helper") {
    const { agent, take } = how;
    const cwd = panes().find((p) => p.terminal === agent.address)?.cwd;
    return kanban(space, args.link(card.id, { terminal: localTerminal(space, agent.address), cwd, take, helper: true }));
  }
  const planning = canPlan(card), working = card.column === "executing", look = working && looking(card);
  // Nothing to go on in, or it sits in a worktree and can't merge.
  if (how.kind === "own" && (!card.session || misplaced(card) || (working && mergesElsewhere(card)))) how = { ...how, kind: "new" };
  if (card.secure && how.worktree) how = { ...how, worktree: false }; // it has a copy
  // The command knows whether there is a repository, and makes the worktree when it starts from another card's branch.
  const name = working && card.merging ? null
    : how.kind === "new" ? (working && !look ? (await kanban(space, args.worktree(card.id))).worktree : null)
    : how.worktree && !look ? worktreeName(card, space) : null;
  const task = planning ? planTask(card) : look ? lookTask(card) : working ? workTask(card, how.kind === "new" ? null : name) : null;
  if (how.kind === "new") return open(space, card, { task, worktree: name }, cx);
  if (how.kind === "link") {
    const { agent, take } = how;
    const cwd = panes().find((p) => p.terminal === agent.address)?.cwd;
    await kanban(space, args.link(card.id, { terminal: localTerminal(space, agent.address), cwd, worktree: name, take }));
    if (task) await tell(agent.address, task, cx, held);
    return;
  }
  if (sessionState(card, space, agents(), terminals()) === "closed") {
    // Resumed, it knows its task already: only the work is said again. A new one needs the task.
    // It resumes in the folder it ran in, or in the card's folder once that one is gone.
    const folder = await firstFolder(space, [card.session.cwd, folderOf(space, card)]);
    const resume = !!folder;
    return open(space, card, { resume, folder, task: resume && !working ? null : task, worktree: name }, cx);
  }
  if (name) await kanban(space, args.link(card.id, { ...known(card), worktree: name }));
  if (working) await tell(address(space, card.session.terminal), task, cx, held);
}

const localTerminal = (space, at) => (space.machine ? at.slice(space.machine.length + 1) : at);
const known = (card) => {
  const { terminal, id, cwd, setup, worktree, secure } = card.session;
  return { terminal, session: id, cwd, setup, worktree, secure };
};

// Opens Claude in a tab. The conversation's id is chosen here and linked first: the agent may ask for
// its card before the terminal is known.
async function open(space, card, { resume = false, folder: where, task, worktree }, cx) {
  const setup = setupFor(card), look = card.column === "executing" && looking(card);
  const link = resume
    ? { ...known(card), ...(where ? { cwd: where } : {}), setup: setupText(setup), ...(worktree ? { worktree } : {}) }
    : { session: randomUUID(), cwd: folderOf(space, card), setup: setupText(setup), worktree, started: true, secure: card.secure };
  const folder = link.cwd || folderOf(space, card);
  const old = card.session;
  // A secure card's tab runs the command, which starts Claude in the container. Refused with the reason when it can't.
  const container = card.secure ? (await kanban(space, args.container(card.id))).argv : [];
  if (!resume) await kanban(space, args.link(card.id, link));
  let terminal;
  try {
    const before = new Set(terminals().map((t) => t.address));
    run("tab.new", {
      space: space.id, name: tabName(card), argv: [...container, ...claudeArgv({ session: link.session, resume, setup, worktree, look, full: card.full })],
      focus: canPlan(card), // planning is a talk; the work goes on behind the board
      ...(folder ? { folder } : {}), ...(task ? { task } : {}),
    });
    terminal = await appeared(space, link.session, before, cx);
  } catch (e) {
    if (!resume) await kanban(space, old && !misplaced(card) ? args.link(card.id, known(card)) : args.unlink(card.id));
    throw e;
  }
  await kanban(space, args.link(card.id, { ...link, terminal }));
}

// Opens a session that the card had before, to read it or go on in it. The card isn't changed: it isn't linked again.
export async function reopen(space, card, s, cx) {
  const folder = await firstFolder(space, [s.cwd]);
  if (!folder) throw new Error("The folder this session ran in is gone, so it can't be resumed.");
  const before = new Set(terminals().map((t) => t.address));
  run("tab.new", { space: space.id, name: tabName(card), folder, focus: true,
    argv: claudeArgv({ session: s.id, resume: true, setup: setupFor(card), full: card.full }) });
  return appeared(space, s.id, before, cx);
}

// The new terminal, by the conversation's id in what it runs; `run` doesn't tell which one it made.
export async function appeared(space, session, before, cx) {
  for (const until = Date.now() + APPEAR; Date.now() < until;) {
    const made = terminals().find((t) => !before.has(t.address) && JSON.stringify(t).includes(session));
    if (made) return localTerminal(space, made.address);
    await cx.sleep(100);
  }
  throw new Error("Claude didn't start in the new tab. That tab may say why.");
}

// Sends a message to a running agent. Only while it reports a status: what is typed after it ended
// would run in the shell it leaves, and while it asks something would answer that.
async function tell(terminal, text, cx, held) {
  let problem = "The session isn't running.";
  for (const until = Date.now() + APPEAR; Date.now() < until;) {
    const status = agents().find((a) => a.address === terminal)?.status;
    const core = status ? await coreStatus(terminal) : null;
    if (status === "blocked" || core === "blocked") throw new Error("The session is waiting for an answer from you. Answer it, then try again.");
    const check = sendCheck(core);
    if (check) {
      // `--if` checks again at the moment of typing. The wait is for a draft of the user's there.
      const send = exec("hc", ["send", ...check, terminal, text], { timeout: 90_000 });
      const r = await awaitSend(send, () => cx.sleep(HELD), held);
      if (r.code === 0) return;
      problem = hcError(r.stderr) || "The message could not be sent.";
    } else if (core) {
      problem = `The session reports "${core}", so nothing was typed.`;
    }
    await cx.sleep(400);
  }
  throw new Error(problem);
}

// The terminal's status in herdr-core, the one `hc send --if` compares; null when it has none.
async function coreStatus(terminal) {
  try {
    const r = await exec("hc", ["get", terminal, "--json"], { timeout: 5_000 });
    return JSON.parse(r.stdout)?.status?.state ?? null;
  } catch {
    return null;
  }
}
