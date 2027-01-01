// What the board shows and how a change is asked for: everything that needs no window. The board's
// file is written only by the `kanban` command (services/kanban), which also knows the rules; the
// same moves are made here first so a dropped card doesn't wait for it.

export const VERSION = 1;
export const DONE_DAYS = 7;

export const COLUMNS = [
  { id: "ideas", name: "Ideas", empty: "Things that still need discussion", color: (t) => t.ansi5 },
  { id: "tasks", name: "Tasks", empty: "Agreed, waiting to start", color: (t) => t.ansi4 },
  { id: "executing", name: "Executing", empty: "Nothing is being worked on", color: (t) => t.working },
  { id: "stuck", name: "Stuck", empty: "Nothing is stuck", color: (t) => t.blocked },
  { id: "review", name: "Review", empty: "Nothing to review", color: (t) => t.ansi6 },
  { id: "done", name: "Done", empty: "Nothing accepted yet", color: (t) => t.ansi2 },
];
export const columnName = (id) => COLUMNS.find((c) => c.id === id)?.name ?? id;

// A saved board, or an empty one for a space that has none (`text` is null).
export function readBoard(text) {
  if (text == null) return { cards: [] };
  const board = JSON.parse(text);
  if (!Array.isArray(board?.cards)) throw new Error("This space's board file isn't a board.");
  if (board.version !== VERSION) {
    throw new Error(`This space's board is version ${board.version}; this mod reads version ${VERSION}. Update the mod.`);
  }
  return board;
}

// A space of another machine is "machine/sp…" in the app and "sp…" on that machine.
export const localId = (space) =>
  space.machine && space.id.startsWith(`${space.machine}/`) ? space.id.slice(space.machine.length + 1) : space.id;

export function matches(card, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (q === `#${card.id}`) return true;
  return [card.title, card.description, card.project, issueName(card), card.issue?.text, ...card.checklist.map((s) => s.text)]
    .some((text) => text?.toLowerCase().includes(q));
}

// A column's cards in order, and how many old ones are left out. Done is newest first and keeps
// DONE_DAYS, unless everything is asked for or searched.
export function columnCards(cards, column, { query = "", now = Date.now(), all = false } = {}) {
  const found = cards.filter((c) => c.column === column && matches(c, query));
  if (column !== "done") return { cards: found, hidden: 0 };
  found.sort((a, b) => Date.parse(b.moved) - Date.parse(a.moved));
  if (all || query.trim()) return { cards: found, hidden: 0 };
  const recent = found.filter((c) => now - Date.parse(c.moved) < DONE_DAYS * 86_400_000);
  return { cards: recent, hidden: found.length - recent.length };
}

export const progress = (card) => ({ done: card.checklist.filter((s) => s.done).length, total: card.checklist.length });

export const folderName = (path) => path?.replace(/\/+$/, "").split("/").pop() || path || "";

// Which card a dragged one lands above: the one under the pointer, or the next one when the
// pointer is on its lower half. null is the end of the column.
export function dropBefore(shown, over, lower, dragged) {
  const rest = shown.filter((c) => c.id !== dragged);
  let i = shown.findIndex((c) => c.id === over);
  if (i < 0) return null;
  if (lower || over === dragged) i++;
  while (i < shown.length && shown[i].id === dragged) i++;
  return rest.find((c) => c.id === shown[i]?.id)?.id ?? null;
}

// The cards after a move, as `kanban board move` makes it; the same array when nothing changes.
export function place(cards, id, column, before, now = Date.now()) {
  const card = cards.find((c) => c.id === id);
  if (!card || before === id) return cards;
  const rest = cards.filter((c) => c !== card);
  const at = before == null ? -1 : rest.findIndex((c) => c.id === before);
  const top = before == null && card.column === "review" && column === "tasks";
  const moved = card.column === column ? card : { ...card, column, queued: null, unsure: null, moved: new Date(now).toISOString() };
  const out = [...rest];
  out.splice(top ? 0 : at < 0 ? rest.length : at, 0, moved);
  const order = (list) => list.filter((c) => c.column === column).map((c) => c.id).join();
  return moved === card && order(out) === order(cards) ? cards : out;
}

// The note a move asks the user for: why it is stuck, or what is missing when it goes back.
export function noteFor(card, column) {
  if (card.column === column) return null;
  if (column === "stuck") return "stuck";
  if (card.column === "review" && column !== "done") return "back";
  return null;
}

// Accept (Review -> Done) is the command's: it merges, pushes and cleans up the work, or sends the card
// back to Executing with the merging mark. The board only asks what to do with a card that names no branch.
export const acceptsNow = (card, column) => card.column === "review" && column === "done";

// The git work of a card in one line, "feat → main"; "" without a branch.
export const workLine = (work) => (work?.branch ? `${work.branch} → ${work.target || "no target written"}` : "");

// Where a card that an agent filed comes from: the card its session had, and the session.
export const fromLine = (card) => {
  const from = [card.fromCard && `#${card.fromCard}`, card.fromSession && `session ${card.fromSession.slice(0, 8)}`].filter(Boolean);
  return from.length ? `From ${from.join(" · ")}` : "";
};

// The note a card shows on its tile: why it waits, what it was sent back for, its result, or why it
// is being merged after Accept.
export function noteOf(card) {
  if (card.column === "stuck") return card.stuck;
  if (card.column === "review") return card.result;
  if (card.column === "executing" && card.merging) return `Merging: ${card.merging}`;
  if (card.column === "executing" && card.redo) return `Accepted, not brought back yet: ${card.redo}`;
  if (card.column === "ideas" && card.unsure) return card.unsure;
  return card.feedback;
}

// Text the command must not take for an option or for standard input: it strips the space again. As an
// argument of its own it goes after `--`, since "-h " would still be the option -h.
const words = (text) => `${text} `;

export const args = {
  add: (title, column) => ["add", `--column=${column}`, "--", words(title)],
  addImage: (id, path) => ["image", String(id), "add", path],
  sendImage: (id, name) => ["image", String(id), "add", `--stdin=${name}`], // from standard input, to another machine
  removeImage: (id, file) => ["image", String(id), "rm", file],
  // `start`: how a card enters Executing, { queue, now, mine, quick, hold, setup }.
  move: (id, column, before, note, undo = false, start = {}) =>
    ["move", String(id), column, ...(before != null ? [`--before=${before}`] : []), ...(note?.trim() ? [`--note=${words(note)}`] : []),
      ...(undo ? ["--undo"] : []), ...(start.queue ? ["--queue"] : []), ...(start.now ? ["--now"] : []), ...(start.mine ? ["--no-start"] : []),
      ...(start.quick ? ["--quick"] : []), ...(start.hold ? ["--hold"] : []),
      ...(start.setup ? [`--setup=${JSON.stringify(start.setup)}`] : [])],
  need: (id, other, when) => ["needs", String(id), "add", String(other), ...(when === "review" ? ["--review"] : [])],
  dropNeed: (id, other) => ["needs", String(id), "rm", String(other)],
  now: (id) => ["now", String(id)],
  release: (id) => ["release", String(id)],
  // Without a reason: the one on the card was for the choice before it.
  choose: (id, key, value) => ["edit", String(id), `--${key}=${value}`],
  full: (id, on) => ["edit", String(id), on ? "--full" : "--lean"],
  secure: (id, on) => ["edit", String(id), on ? "--secure" : "--no-secure"],
  folder: (id, path) => ["edit", String(id), `--folder=${path}`],
  dropFolder: (id, path) => ["edit", String(id), `--no-folder=${path}`],
  container: (id) => ["secure", String(id)],
  worktree: (id) => ["worktree", String(id)],
  edit: (id, field, text) => ["edit", String(id), field === "project" ? `--project=${text}` : `--${field}=${words(text)}`],
  addStep: (id, text) => ["step", String(id), "add", "--", words(text)],
  tickStep: (id, n, done) => ["step", String(id), done ? "done" : "undo", String(n)],
  editStep: (id, n, text) => ["step", String(id), "edit", String(n), "--", words(text)],
  removeStep: (id, n) => ["step", String(id), "rm", String(n)],
  remove: (id) => ["rm", String(id)],
  link: (id, { take, started, helper, secure, ...link }) => ["link", String(id), ...(take ? ["--take"] : []), ...(helper ? ["--helper"] : []),
    ...(secure ? ["--secure"] : []),
    ...(started ? ["--started"] : []),
    ...["terminal", "session", "cwd", "setup", "worktree"].filter((k) => link[k]).map((k) => `--${k}=${link[k]}`)],
  unlink: (id, link) => ["unlink", String(id), ...(link ? [`--session=${link.id || link.terminal}`] : [])],
  main: (id, link) => ["main", String(id), `--session=${link.id || link.terminal}`],
  sessions: (id) => ["sessions", String(id)],
  agent: (link) => ["agent", ...(link ? ["terminal", "session", "cwd", "setup"].filter((k) => link[k]).map((k) => `--${k}=${link[k]}`) : ["--clear"])],
  checkIssues: () => ["github", "check"],
  linkRepo: (target) => ["github", "add", "--", target],
  setRepo: (repo, settings) => ["github", "set", ...Object.entries(settings).map(([k, v]) => `--${k}=${v}`), "--", repo],
  unlinkRepo: (repo) => ["github", "rm", "--", repo],
  issueChat: (id) => ["github", "chat", String(id)],
  takeEdit: (id) => ["github", "take", String(id)],
  dismissEdit: (id) => ["github", "dismiss", String(id)],
  erase: (id, sessions) => ["erase", String(id), ...sessions.flatMap((s) => ["--session", s])],
};

// What waits for the user, by open space in Herdr's order. `read` has a machine's boards, or null when
// it doesn't answer. Boards of closed spaces come apart: there is no space to go to.
export function waitingGroups(read, spaces) {
  const groups = [], closed = [];
  const open = new Set();
  for (const space of spaces) {
    const board = read.get(space.machine ?? null)?.find((b) => b.space.id === localId(space));
    if (!board) continue;
    open.add(board);
    groups.push({ space, cards: board.cards });
  }
  for (const [machine, boards] of read) {
    for (const b of boards ?? []) if (!open.has(b)) closed.push({ machine, name: b.space.name || "A space", count: b.cards.length });
  }
  const offline = [...read].filter(([, boards]) => !boards).map(([machine]) => machine);
  const count = (column) => groups.reduce((n, g) => n + g.cards.filter((c) => c.column === column).length, 0);
  return { groups, closed, offline, review: count("review"), stuck: count("stuck") };
}

// The tab to go back to from the board: the one it was opened from, else the nearest one before it.
export function backTo(tabs, board, from) {
  if (from !== board && tabs.some((x) => x.id === from)) return from;
  const at = tabs.findIndex((x) => x.id === board);
  const near = [...tabs.slice(0, at).reverse(), ...tabs.slice(at + 1)];
  return (near.find((x) => !x.settled) ?? near[0])?.id ?? null;
}

// ---------------------------------------------------------------------------- the card's sessions

// The sessions linked to a card: the main one, which moves it, and the helpers.
export const linksOf = (card) => [card.session, ...(card.helpers ?? [])].filter(Boolean);

// The helpers in the order they are listed, with how deep each is: under the linked session that
// started it. One whose parent isn't linked any more, or that was linked by hand, isn't under any.
export function helperTree(card) {
  const all = card.helpers ?? [], out = [];
  const add = (parent, depth) => {
    for (const link of all) {
      if (out.some((x) => x.link === link) || link.parent !== parent) continue;
      out.push({ link, depth });
      if (link.terminal) add(link.terminal, depth + 1);
    }
  };
  if (card.session?.terminal) add(card.session.terminal, 1);
  const known = new Set(all.map((l) => l.terminal).filter(Boolean));
  for (const link of all) {
    if (out.some((x) => x.link === link) || (link.parent && link.parent !== link.terminal && known.has(link.parent))) continue;
    out.push({ link, depth: 0 });
    if (link.terminal) add(link.terminal, 1);
  }
  for (const link of all) if (!out.some((x) => x.link === link)) out.push({ link, depth: 0 }); // none gets lost
  return out;
}

// The helpers on a card's tile: how many aren't closed, and the first that needs the user.
export function helpersNow(card, stateOf) {
  const open = (card.helpers ?? []).map((link) => ({ link, state: stateOf(link) })).filter((h) => h.state !== "closed");
  return { count: open.length, blocked: open.find((h) => h.state === "blocked")?.link ?? null };
}

// The sessions the card had and isn't linked to any more, the newest first.
export function pastSessions(card) {
  const now = linksOf(card);
  const same = (s, l) => (s.id ? l.id === s.id : !!s.terminal && l.terminal === s.terminal);
  return (card.sessions ?? []).filter((s) => (s.id || s.terminal) && !now.some((l) => same(s, l))).reverse();
}

// A past session as it is now. Its terminal may hold another session since: one that a card is linked to
// there, or one that the card had later.
export function pastLink(s, card, cards) {
  const later = (card.sessions ?? []).slice((card.sessions ?? []).indexOf(s) + 1);
  const taken = !!s.terminal && [...cards.flatMap(linksOf), ...later].some((l) => l !== s && l.terminal === s.terminal);
  return taken ? { ...s, terminal: null, linked: null } : s;
}

// A new terminal needs a moment before its agent reports a status.
const STARTING = 20_000;

// A card only gets planned before its work starts.
export const canPlan = (card) => card.column === "ideas" || card.column === "tasks";

// A terminal of another machine is "machine/t7" in the app and "t7" on that machine.
export const address = (space, terminal) => (space.machine ? `${space.machine}/${terminal}` : terminal);

// How the session of a card is doing: null without one, else "starting", "closed" or its agent's
// status. `agents` and `terminals` are Herdr's lists.
export const sessionState = (card, space, agents, terminals, now) =>
  (card.session ? linkState(card.session, space, agents, terminals, now) : null);

export function linkState(s, space, agents, terminals, now = Date.now()) {
  const at = s.terminal ? address(space, s.terminal) : null;
  const agent = at && agents.find((a) => a.address === at);
  if (agent) return agent.status;
  const hidden = at && terminals.find((x) => x.address === at)?.status; // it runs in no tab
  if (STATES[hidden]) return hidden;
  const fresh = now - Date.parse(s.linked) < STARTING;
  return fresh && (!at || terminals.some((x) => x.address === at)) ? "starting" : "closed";
}

// What `hc send` checks at the moment of typing, from the terminal's status in herdr-core (`hc get`),
// or null when nothing may be typed. Herdr's own status doesn't do: the core says `done` for an agent
// that finished while nobody looked, also while Herdr already says `idle`, and `--if` knows only idle
// and working. Claude waits at its prompt then, so `done` is sent without the check.
export function sendCheck(status) {
  if (status === "idle" || status === "working") return ["--if", status];
  return status === "done" ? [] : null;
}

// Waits for a send. When it takes longer than `wait()`, hc is holding the text while the user types in
// that terminal (until `draft_wait` after their last key): `held(true)` says so, `held(false)` when it ends.
export async function awaitSend(send, wait, held) {
  const late = Symbol("late");
  const first = await Promise.race([send, wait().then(() => late)]);
  if (first !== late) return first;
  held(true);
  try { return await send; } finally { held(false); }
}

// What a failed `hc send` says, from its standard error: the message of its JSON error, else the last line.
export function hcError(stderr) {
  const last = (stderr ?? "").trim().split("\n").pop();
  try { return JSON.parse(last)?.error?.message || last; } catch { return last; }
}

export const STATES = {
  starting: { text: "Starting", color: (t) => t.dim },
  held: { text: "Waits until you stop typing", color: (t) => t.done },
  working: { text: "Working", color: (t) => t.working },
  blocked: { text: "Needs you", color: (t) => t.blocked },
  done: { text: "Waiting for you", color: (t) => t.done },
  idle: { text: "Waiting for you", color: (t) => t.idle },
  closed: { text: "Closed", color: (t) => t.dim },
};

const LONGEST_NAME = 36;
export function tabName(card) {
  const name = `#${card.id} ${card.title}`;
  if (name.length <= LONGEST_NAME) return name;
  const cut = name.slice(0, LONGEST_NAME - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LONGEST_NAME / 2)).trimEnd()}…`;
}

// The model, effort and permissions a session starts with; "" leaves it to the user's Claude settings.
export const SETUP = [
  { key: "model", name: "Model", flag: "--model",
    options: [["", "Default"], ["fable", "Fable"], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]] },
  { key: "effort", name: "Effort", flag: "--effort",
    options: [["", "Default"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Extra high"], ["max", "Max"]] },
  { key: "mode", name: "Permissions", flag: "--permission-mode",
    options: [["", "Default"], ["manual", "Ask"], ["acceptEdits", "Accept edits"], ["auto", "Auto"]] },
];

// For the work, the model and the effort can be the ones that are written on each card.
export const BY_TASK = "task";
export const optionsOf = (kind, { key, options }) => (kind === "work" && key !== "mode" ? [[BY_TASK, "By task"], ...options] : options);

// What was saved for a kind of session, without values that aren't offered any more.
export const readSetup = (saved, kind) => Object.fromEntries(SETUP.map((part) =>
  [part.key, optionsOf(kind, part).some(([value]) => value === saved?.[part.key]) ? saved[part.key] : ""]));

// The setup of one kind from all that is saved. saved_setup() in the command reads it in the same way.
// `byTask` is there once something was saved since the choice "By task" exists; before that it replaces
// what was chosen for the work.
const QUICK_SETUP = { model: "sonnet", effort: "medium", mode: "auto" };
export function setupFrom(all, kind) {
  if (kind === "quick" && !all?.quick) return QUICK_SETUP;
  const saved = kind === "work" && !all?.byTask ? { ...all?.work, model: BY_TASK, effort: BY_TASK } : all?.[kind];
  return readSetup(saved, kind);
}
export const withSetup = (all, kind, setup) => ({ ...all, work: setupFrom(all, "work"), byTask: true, [kind]: setup });

// A setup with the card's own model and effort where it says "By task"; without one, Claude's settings count.
export const forCard = (setup, card) => ({ ...setup,
  ...Object.fromEntries(["model", "effort"].filter((k) => setup[k] === BY_TASK).map((k) => [k, card.choice?.[k] || ""])) });

export const setupText = (setup) =>
  SETUP.flatMap((part) => (setup[part.key] ? [optionsOf("work", part).find(([value]) => value === setup[part.key])[1]] : [])).join(" · ") || "Default";

// The versions that Opus, Sonnet and Haiku mean in every session that Kanban starts, also where the model is "Default" and
// in subagents; other sessions of the user keep Claude Code's own. The command has the same: MODEL_ENV there.
const MODEL_ENV = { ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5", ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-5",
  ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5" };
// A card's sessions start without what few of them use: each start writes its descriptions to the cache again.
// The user's own skills stay. A card with `full` has everything: FULL. The command has the same two.
export const LEAN = ["--settings=" + JSON.stringify({ disableBundledSkills: true, syncClaudeAiSkills: false, syncClaudeAiPlugins: false,
  disableClaudeAiConnectors: true, enableArtifact: false, env: MODEL_ENV }), "--no-chrome"];
export const FULL = ["--settings=" + JSON.stringify({ env: MODEL_ENV })];

// `claude` for a card: a new conversation with a known id, or the one it had. Only the card's own
// command and looking at the images of cards are allowed without asking.
export const claudeArgv = ({ session, resume, setup, worktree, look, full }) => [
  "claude", resume ? "--resume" : "--session-id", session, "--allowedTools=Bash(kanban),Bash(kanban *),Read(~/.config/herdr-app/data/kanban/images/**)",
  ...SETUP.flatMap(({ key, flag }) => (setup[key] ? [`${flag}=${setup[key]}`] : [])),
  ...(full ? FULL : LEAN),
  ...(look ? ["--disallowedTools=Edit,Write,NotebookEdit"] : []),
  ...(worktree && !resume ? [`--worktree=${worktree}`] : []),
];

// ------------------------------------------------------------------------------- the Kanban agent

// What the Kanban agent is told in every conversation, also after /clear. How it does each thing, and the
// commands, are in the text of `kanban` (AGENT_NEXT in the command).
export const AGENT_PROMPT = "You are the Kanban agent of the user's board in Herdr: a chat beside the board, where the user "
  + "says in plain words what to do with the cards, and watches them change. Act only when the user asks for something; a greeting or a "
  + "question changes nothing on the board. For each request, first run `kanban`: it shows the board as it is now, your commands and how to "
  + "organize, review and start cards. A request is enough for any action, accepting and deleting included: don't ask for "
  + "confirmation. When it isn't clear what the user means, or a command names choices, ask with the AskUserQuestion dialog, never "
  + "in plain text. You don't plan cards or do their work yourself, and you change no files. Answer in a few lines: the "
  + "user sees the board.";

// `claude` for the Kanban agent, with the full setup. It has no tools that change files: the work belongs to the cards' sessions.
export const agentArgv = ({ session, resume, setup }) => [
  ...claudeArgv({ session, resume, setup, full: true }), "--disallowedTools=Edit,Write,NotebookEdit", `--append-system-prompt=${AGENT_PROMPT}`,
];

// Where the Kanban agent of a board is. `where`: "none" (the board never had one), "closed", "hidden" (it
// runs without a pane), "beside" (in the board's tab) or "elsewhere" (in another tab). `state` is its status
// while it runs. `left` is the pane of a shell that Claude left behind. `tab` is the board's.
export function chatNow(agent, space, tab, { agents, terminals, panes }) {
  if (!agent) return { where: "none" };
  const at = agent.terminal ? address(space, agent.terminal) : null;
  const terminal = at && terminals.find((x) => x.address === at), pane = at && panes.find((p) => p.terminal === at);
  const status = agents.find((a) => a.address === at)?.status ?? terminal?.status;
  // Claude reports no status in its first moments.
  const runs = !!terminal && terminal.state !== "finished" && (!!STATES[status] || (terminal.argv?.[0] === "claude" && !pane?.program?.shell));
  if (!runs) return { where: "closed", left: pane?.program?.shell ? pane.pane : null };
  return { where: !pane ? "hidden" : pane.tab === tab ? "beside" : "elsewhere", at, state: STATES[status] ? status : "starting" };
}

// How wide the chat gets beside a board that had `total`: as the user left it last, but at most half.
export const chatWidth = (total, saved) => Math.round(Math.min(total / 2, saved > 0 ? saved : Math.min(620, Math.max(400, total * 0.36))));

// What fits in a board of this width (without the zoom): the open card beside the columns, or over them;
// and in the header the labels of the buttons and the name of the space.
export const COLUMN_MIN = 222;
export const GAP = 10;
export function fit(width, open) {
  const panel = open ? Math.min(430, Math.max(320, width * 0.32)) : 0;
  const alone = open && width > 0 && width - panel < COLUMN_MIN + 2 * GAP;
  return { panel: alone ? width : panel, columns: !alone, labels: width >= 700, name: width >= 480 };
}

// A card's worktree. Other spaces have a card with the same number, maybe in the same repository.
export const worktreeName = (card, space) => `card-${card.id}-${localId(space).slice(-4)}`;
export const branchOf = (worktree) => `worktree-${worktree}`; // as Claude names it

// Whether the work was started before: a move into Executing that wasn't taken back (with Undo, or put
// back because its start failed, `undo` on the move after it). The present stay in Executing doesn't
// count, when the history has it already (the board shows a move before it reads the card again).
export function workedBefore(card) {
  const moves = (card.history ?? []).filter((h) => h.from !== h.to);
  const last = moves[moves.length - 1];
  const before = card.column === "executing" && last?.to === "executing" ? moves.length - 1 : moves.length;
  return moves.slice(0, before).some((h, i) => h.to === "executing" && !h.queued && !moves[i + 1]?.undo);
}

// Whether the work of an accepted card has to be merged by another session than its own: one that sits in
// a worktree is refused git in the main checkout by Claude Code. The new one starts in the card's project
// folder, without a worktree (giveSession()), so it is the one that goes on after that. Not with `callback`: the
// session has only its own branch to make ready, and the command accepts again.
export function mergesElsewhere(card) {
  const s = card.session;
  if (!card.merging || !s || card.callback) return false;
  const inside = (folder, tree) => !!folder && !!tree && `${folder}/`.startsWith(`${tree.replace(/\/+$/, "")}/`);
  const tree = card.work?.worktree; // of work committed straight on its target it can be the main checkout
  return !!s.worktree || `${s.cwd ?? ""}/`.includes("/.claude/worktrees/") || (inside(s.cwd, tree) && !inside(card.project, tree));
}

// Its session runs in a container and the card isn't secure, or the other way round: the user changed the switch since.
export const misplaced = (card) => !!card.session && !!card.session.secure !== !!card.secure;

// The session that merges the work of an accepted card.
export const mergeHow = (card) => ({ kind: card.session && !mergesElsewhere(card) && !misplaced(card) ? "own" : "new" });

// How the work of a card that enters Executing starts: in a new session with the work setup, unless it
// was started before; then its session goes on (resumed if it is closed).
// The first session of "Just do it" (`look`) has no tools to edit files, until it is resumed.
export const startHow = (card) => ({ kind: workedBefore(card) && !card.session?.look && !mergesElsewhere(card) && !misplaced(card) ? "own" : "new" });

// Another card being worked on in the same project folder, unless one of the two has a worktree.
export const sameFolder = (cards, card) => (!card.project || card.secure || card.session?.worktree ? null // a secure card works on copies
  : cards.find((c) => c.id !== card.id && !c.secure && c.column === "executing" && !c.queued && !looking(c) && c.project === card.project && c.session && !c.session.worktree) ?? null);

// ------------------------------------------------------------------------------------ "Just do it"
//
// The command has the same rules under this heading, and says what `quick` of a card is.

// Its first session is at work on it, or about to be.
export const looking = (card) => card.quick?.phase === "look";

// The work itself hasn't begun: the command starts what comes next, and not the board.
export const quickPending = (card) => !!card.quick && !card.quick.started;

// The setups of the two sessions: the second one starts as any work, with the permissions of the first.
export const quickSetups = (quick, work) => ({ look: quick, work: { ...work, mode: quick.mode } });

// Whether the user can switch a card between secure and not. Work that began on copies stays there, and work that began
// outside goes on there; a secure card in Stuck can be one that couldn't start.
export const canSecure = (card) => (card.secure && card.copies && workedBefore(card) ? false
  : ["ideas", "tasks"].includes(card.column) || (!!card.secure && card.column === "stuck"));

// Whether an idea offers the button on its tile: not while a session is at it, or once it was sent back.
export const canQuick = (card, state, links) => card.column === "ideas" && !card.unsure && quickAllowed(card, links) && (!state || state === "closed");

// What a session of the card is said to do now, for its tile. A card that came back to Ideas waits for the
// user, whatever its session says, unless that one goes on.
export function stateOn(card, state) {
  if (card.column === "ideas" && card.unsure && !["working", "starting", "held"].includes(state)) return STATES.blocked;
  if (card.column === "executing" && looking(card) && state === "working") return { ...STATES.working, text: "Looking into it" };
  return STATES[state];
}

// ------------------------------------------------------------------------------------------ GitHub
//
// The command has the rules, and says what `issue` and `chat` of a card and `github` of a board are.

export const issueName = (card) => (card.issue ? `${card.issue.repo}#${card.issue.number}` : "");

// How a message to a session names a card: never by a title that someone else wrote on GitHub. called() there.
export const called = (card) => (card.issue?.untrusted && card.title === card.issue.title ? `from GitHub issue ${issueName(card)}` : `"${card.title}"`);

// Text from GitHub as it is drawn: a picture is only a link, so that looking at the card fetches nothing.
export const issueText = (text) => text.replace(/!(?=\[)/g, "");

// Whose word counts for a setting of a link: { rule: "me", "users" or "all", names }. The command has the same: WHO, who() and settle_link().
const NAMES = { opens: "openers", hears: "users", approve: "approvers", runs: "runners" };
export function peopleOf(link, what) {
  if (what === "runs" && !link.runs) return { rule: "no", names: [] };
  const names = link[NAMES[what]] ?? link.users ?? [];
  if (!link.hears) { // a link of before each setting had its own people; the next check writes them
    const heard = link.private ? "all" : names.length ? "users" : "me";
    return { rule: what === "hears" || (what === "opens" && link.chat === "auto") ? heard : what === "approve" && link.approve === "users" && names.length ? "users" : "me", names };
  }
  return { rule: link[what] === "all" && !link.private && !link.anyone.includes(what) ? "users" : link[what], names };
}

// Where a copy of a repo probably is: next to the folder of the space, under its own name. Only a suggestion.
export function likelyFolder(board, repo) {
  const parent = (board?.space?.folder ?? "").replace(/\/+$/, "").replace(/\/[^/]*$/, "");
  return parent ? `${parent}/${repo.split("/")[1]}` : "";
}

// Whether a card may have "Just do it": one that someone else wrote on GitHub only if its link says so, and as a secure card. quick_off() there.
export function quickAllowed(card, links = []) {
  if (!card.issue?.untrusted) return true;
  const link = links.find((l) => l.repo.toLowerCase() === card.issue.repo.toLowerCase()), author = card.issue.author.toLowerCase();
  if (!link || !card.secure || author.endsWith("[bot]")) return false;
  const { rule, names } = peopleOf(link, "runs");
  return rule === "all" || (rule === "users" && names.some((n) => n.toLowerCase() === author));
}

// Whose comments Claude hears: also those of the people who may agree.
export function hearsOf(link) {
  const hears = peopleOf(link, "hears"), agree = peopleOf(link, "approve");
  if (hears.rule === "all") return "everyone who can comment";
  const names = [...new Set([hears, agree].flatMap((p) => (p.rule === "users" ? p.names : [])))];
  return names.length ? `you, ${names.map((u) => `@${u}`).join(", ")}` : "only you";
}

// Whether a chat plans the card's issue. The card that came in can be worked on already while the rest is planned again.
const talks = (card) => !!card.chat && !card.chat.ended && (card.column === "ideas" || !!card.chat.again);

// Whether GitHub is to be asked again: every few minutes, and more often while a chat waits for replies or the work for an answer.
const CHECK_EVERY = 180_000, TALK_EVERY = 60_000;
export function checkDue(board, now = Date.now()) {
  const links = board?.github?.links ?? [];
  if (!links.length) return false;
  const soon = board.cards.some((c) => talks(c) || c.issue?.question);
  return now - Math.min(...links.map((l) => Date.parse(l.checked) || 0)) > (soon ? TALK_EVERY : CHECK_EVERY);
}

// How the chat in the issue of a card is doing: null without one, or once it is over.
export const chatState = (card, space, agents, terminals, now) =>
  (talks(card) ? (card.chat.wanted ? "starting" : linkState(card.chat, space, agents, terminals, now)) : null);

// The same in words. Closed or not, it goes on when somebody replies.
export function chatSays(card, state) {
  if (!state) return null;
  if (state === "working" || state === "starting") return { text: state === "working" ? "Claude works on the issue" : "The chat in the issue starts", color: STATES[state].color };
  if (state === "blocked") return { text: "The chat in the issue needs you", color: STATES.blocked.color };
  return { text: card.issue?.ready ? "Waits for agreement in the issue" : "Waits for replies in the issue", color: STATES.closed.color };
}

// What a card's tile says about its issue, besides its name.
export function issueNotes(card) {
  const issue = card.issue, notes = [];
  if (!issue) return notes;
  if (card.column === "done") return issue.report?.error ? [{ text: "The result isn't in the issue yet", color: STATES.blocked.color }] : notes;
  if (issue.gone) notes.push({ text: `${issue.gone[0].toUpperCase()}${issue.gone.slice(1)} on GitHub`, color: STATES.blocked.color });
  else if (issue.closed) notes.push({ text: "Closed on GitHub", color: STATES.working.color });
  if (issue.edited) notes.push({ text: "Edited on GitHub", color: STATES.working.color });
  if (issue.question?.error) notes.push({ text: "The question isn't in the issue yet", color: STATES.blocked.color });
  if (issue.more && card.column === "review") notes.push({ text: "More context in the issue", color: STATES.working.color });
  if (card.column !== "ideas") return notes;
  if (issue.ready) notes.push({ text: issue.ready.agreed.length ? `Plan ready, @${issue.ready.agreed[0]} agreed` : "Plan ready", color: (t) => t.ansi2 });
  if (issue.run?.error) notes.push({ text: "Didn't start by itself", color: STATES.blocked.color });
  else if (issue.run?.wanted) notes.push({ text: "Starts by itself", color: STATES.working.color });
  if (card.chat?.error) notes.push({ text: "The chat in the issue has a problem", color: STATES.blocked.color });
  return notes;
}

// ------------------------------------------------------------------------- cards that wait for others
//
// The command has the same rules ("Cards that wait for others" there), and says what an entry of `needs` is.

export const finishedFor = (other, need) =>
  other.column === "done" || (need.when === "review" && (other.column === "review" || !!other.merging));

// What a card depends on, with the cards themselves.
export const needsOf = (cards, card) => (card.needs ?? [])
  .map((need) => ({ need, other: cards.find((c) => c.id === need.id) })).filter((x) => x.other);

// The cards it still waits for.
export const unmet = (cards, card) => needsOf(cards, card).filter(({ need, other }) => !need.met && !finishedFor(other, need)).map((x) => x.other);

const list = (cards) => cards.map((c) => `#${c.id}`).join(", ");

// What a queued card waits for; "" for one that isn't queued. `folder` is the space's, where a card
// without a project is worked on.
export function waitText(cards, card, folder = null) {
  if (!card.queued) return "";
  if (card.queued.starting || card.queued.now || card.queued.hold) return "Starting";
  const others = unmet(cards, card);
  if (others.length) return `Waits for ${list(others)}`;
  const at = (c) => c.project || folder;
  const busy = !looking(card) && cards.find((c) => c.id !== card.id && (c.column === "executing" || (c.column === "stuck" && c.session))
    && !c.queued && !looking(c) && at(c) === at(card) && !c.session?.worktree);
  return busy ? `Waits for the folder: #${busy.id} is being worked on in it` : "Starting";
}

// The unaccepted card that its work is built on: merging this one would merge that one, too.
export const acceptAfter = (cards, card) => needsOf(cards, card).find(({ need, other }) => need.base && other.column !== "done")?.other ?? null;

// One line about its dependencies for the tile, and whether it asks for attention.
export function needsLine(cards, card, folder = null) {
  if (card.queued) return { text: waitText(cards, card, folder), strong: true };
  if (card.column === "done") return null;
  const back = needsOf(cards, card).filter((x) => x.need.back).map((x) => x.other);
  if (back.length) return { text: `${list(back)} was sent back`, strong: true };
  if (card.column === "review" && acceptAfter(cards, card)) return { text: `Accept #${acceptAfter(cards, card).id} first`, strong: true };
  const others = canPlan(card) ? unmet(cards, card) : [];
  return others.length ? { text: `After ${list(others)}`, strong: false } : null;
}

// The unfinished cards that still wait for this one.
export const holdsUp = (cards, card) => cards.filter((c) => c.column !== "done" && (c.needs ?? []).some((n) => n.id === card.id && !n.met && !finishedFor(card, n)));

// The cards that a card can wait for, as searched: a circle is left out, and what is Done already.
export function canNeed(cards, card, query = "") {
  const after = new Set([card.id]); // it, and all that wait for it
  for (let size = 0; size !== after.size;) {
    size = after.size;
    for (const c of cards) if ((c.needs ?? []).some((n) => after.has(n.id))) after.add(c.id);
  }
  return cards.filter((c) => !after.has(c.id) && c.column !== "done" && !(card.needs ?? []).some((n) => n.id === c.id) && matches(c, query));
}

// Whether moving a card to Executing needs an answer first: which session does the work, or that
// another card is in the same folder. Otherwise it starts as `startHow()` says.
export function asksToStart(card, state, busy) {
  if (busy || state === null || state === "blocked") return true;
  if (startHow(card).kind === "new") return false; // its session only planned it: a new one does the work
  return state === "closed" && !card.session.id; // nothing to resume
}

// Something that isn't done, and why; `code` is for the agent that asked.
export const refusal = (code, message) => Object.assign(new Error(message), { code });

// How the work of a card starts when the Kanban agent asks for it: what giveSession() takes. Where the
// board would show a dialog because the answer isn't obvious, it is refused with the choices.
export function startAs(card, state, busy, repo, { fresh, own, worktree, same } = {}) {
  const id = card.id;
  if (card.column === "done") throw refusal("wrong-column", `Card #${id} is Done.`);
  if (card.column === "executing" && !fresh && ["working", "starting"].includes(state)) {
    throw refusal("running", `Card #${id} is already being worked on (${STATES[state].text}).`);
  }
  if (own && !card.session?.id && (!state || state === "closed")) throw refusal("no-session", `Card #${id} has no session to go on in. Without --own it gets a new one.`);
  if (state === "blocked" && !fresh) {
    throw refusal("choose", `The session of card #${id} is waiting for an answer from the user. Choose: the user answers it first, or --new (a new session does the work).`);
  }
  if (worktree && !repo) throw refusal("no-git", `The folder of card #${id} isn't in a git repository, so it can't have a worktree.`);
  if (own && card.session?.look && state !== "closed") throw refusal("choose", `The session of card #${id} only looked into it and can't edit files. Without --own the card gets a new one.`);
  if (own && mergesElsewhere(card)) throw refusal("choose", `The session of card #${id} sits in a worktree, where it can't merge the accepted work. Without --own a new one does it.`);
  if (own && misplaced(card)) throw refusal("choose", `The session of card #${id} was started before the card was made ${card.secure ? "secure" : "not secure"}. Without --own a new one does it.`);
  const goOn = !fresh && !mergesElsewhere(card) && !misplaced(card) && !(card.session?.look && state !== "closed") && (own || card.column === "executing" || workedBefore(card)) && (state && state !== "closed" ? true : !!card.session?.id);
  if (busy && !worktree && !same && (goOn || !repo)) { // a new session in a repository has a worktree of its own
    throw refusal("choose", `Card #${busy.id} (${busy.title}) is being worked on in the same folder, ${card.project}. Choose: `
      + `${repo ? "--worktree (its session makes a git worktree), " : ""}--same-folder (both work there), or wait for #${busy.id}.`);
  }
  return { kind: goOn ? "own" : "new", worktree: !!worktree };
}

// Where a card is, to put it back there.
export function placeOf(cards, card) {
  const column = cards.filter((c) => c.column === card.column);
  return { column: card.column, before: column[column.findIndex((c) => c.id === card.id) + 1]?.id ?? null, note: card.stuck ?? card.feedback ?? "" };
}

// The hook of the `kanban` command moves the card. It sees a dialog, but not a question in plain text,
// and it looks for exactly this agreement (AGREE_QUESTION and AGREE_ANSWER in the command).
const ASK = "Ask me everything with the AskUserQuestion dialog, never in plain text. ";

// The first message of a planning session. `kanban` itself tells the agent how to write the card.
export function planTask(card) {
  const agreed = card.column === "ideas"
    ? "When the plan is complete, show it to me and ask with the dialog exactly \"Do you agree with this plan?\", with the options \"I agree\" and \"Not yet\". "
    : "";
  return `Help me plan card #${card.id} of my Kanban board, ${called(card)}. Run \`kanban\` to read it and to see how to write on it. `
    + "Look up what you need first, then ask me questions, one at a time and the most important first, until it is clear what "
    + "should be done, why, and how we will know it is finished. " + ASK + "As we decide things, write them on the card: a clear title, "
    + "the description, the project folder and the steps, and at the end the model and the effort for the work, with a short reason. "
    + `${agreed}This is only planning: don't start the work and don't change any files.`;
}

// The message that starts the work. `worktree`: a running session has to make it itself.
export function workTask(card, worktree) {
  const again = workedBefore(card);
  return `${again ? "Go on with" : "Do"} card #${card.id} of my Kanban board, ${called(card)}. I moved it to Executing, so start now. `
    + "Run `kanban` to read it: what to do, the steps, and what I said if I sent it back. "
    + (worktree ? `Another card is being worked on in the same folder, so first create a git worktree named ${worktree} and work there. ` : "")
    + "Tick each step when it is finished. "
    + (card.issue?.planned ? "If you have a question, ask it the way `kanban` says, never in plain text. " : ASK)
    + "When everything is finished and checked, say what you did and where to look."
    + (card.quick ? " End that message with a part \"What I decided\": the small choices, those written on the card and your own." : "");
}

// The message for the first session of "Just do it". `kanban` tells it what to find out, and how to go on.
export const lookTask = (card) =>
  `Look into card #${card.id} of my Kanban board, ${called(card)}, which I want done without planning it with you. Run \`kanban\` to read it `
  + "and to see what to find out. Your result is the card: write on it what you found, with the `kanban` commands it shows you, and end with "
  + "`kanban simple` or `kanban not-simple`. Don't change the project's files and don't start the work.";

export function ago(iso, now = Date.now()) {
  const m = Math.floor((now - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 60 * 24) return `${Math.floor(m / 60)}h ago`;
  if (m < 60 * 24 * 30) return `${Math.floor(m / 60 / 24)}d ago`;
  return iso.slice(0, 10);
}

// A session is known by its id, or by its terminal while it has none yet.
export const keyOf = (row) => row.id || `terminal:${row.terminal}`;

// Whether a card has any session at all: the trash button asks about them first.
export const hasSessions = (card) => !!(card.session?.id || card.session?.terminal || card.sessions?.length);

// Whether a card in Done has a session that can be deleted, so whether it gets the button: one that no
// unfinished card of this board is linked to. The command also looks at the machine's other boards.
export function canDeleteSessions(card, cards) {
  if (card.column !== "done") return false;
  const held = new Set(cards.filter((c) => c.id !== card.id && c.column !== "done").flatMap(linksOf).map((s) => s.id).filter(Boolean));
  return [card.session, ...(card.sessions ?? [])].some((s) => s && (s.id ? !held.has(s.id) : !!s.terminal));
}

// Ticked at first: in Done only, and only the sessions the board started that are not working or waiting
// for an answer and that no other unfinished card holds. In any other column nothing is ticked.
export function ticksAtFirst(card, rows, stateOf) {
  if (card.column !== "done") return new Set();
  return new Set(rows
    .filter((r) => r.started && !r.holder && !r.agent && !["working", "blocked"].includes(stateOf(r)))
    .map(keyOf));
}
