// The Kanban agent's chat: a Claude Code session in a terminal pane right of the board, in the board's tab.
// Its button opens it, hides it (it goes on without a pane), shows it again, and resumes it when it was closed.
// Which session it is stands in the board's file (`kanban board agent`).

import { randomUUID } from "crypto";
import { spaces, panes, agents, terminals, home, run, settings, shared, setShared } from "herdr";
import { args, agentArgv, chatNow, chatWidth, setupText } from "./board.js";
import { kanban } from "./store.js";
import { appeared, firstFolder, setupOf } from "./session.js";
import { boardPane } from "./tabs.js";

const WIDTH = "kanban.chat"; // Herdr's shared value with the width the user gave the chat
const SETTLE = 2_000;        // how long the board may take to get its new width
const LEAST = 200;           // px; a chat below the board leaves its width as it was

const zoom = () => settings()?.zoom || 1;

export const chatHere = (space, agent) =>
  (space ? chatNow(agent, space, boardPane(space)?.tab, { agents: agents(), terminals: terminals(), panes: panes() }) : { where: "none" });

// What the button does. `view` is the board; its tab is on screen, since its button was clicked.
export async function toggleChat(view, cx) {
  const { space, board } = view, mine = boardPane(space);
  const { where, at, left } = chatHere(space, board.agent);
  if (!mine) return;
  if (where === "elsewhere") return run("agent.focus", { terminal: at });
  if (where === "beside") {
    const zoomed = [mine, panes().find((p) => p.terminal === at)].find((p) => p?.zoomed);
    if (zoomed) return run("pane.zoom", { pane: zoomed.pane }); // it is there, behind the board
    view.hidFrom = { width: view.width, until: Date.now() + SETTLE };
    run("terminal.park", { terminal: at });
    return; // the board takes the keyboard when the pane is gone (follow)
  }
  const total = view.width;
  run("pane.focus", { pane: mine.pane }); // the chat goes right of the focused pane
  if (where === "hidden") run("terminal.keep", { terminal: at, place: "right" });
  else {
    if (left) run("pane.close", { pane: left });
    await start(space, board.agent, cx);
  }
  await setWidth(view, mine.pane, total, cx);
}

// Starts Claude, in the conversation it had if that was saved. The board gets the session first: the
// agent may run `kanban` before its terminal is known.
async function start(space, old, cx) {
  const resume = !!old?.id && !!(await kanban(space, args.agent({})))?.saved;
  const session = resume ? old.id : randomUUID(), setup = setupOf("agent");
  const folder = await firstFolder(space, [resume ? old.cwd : null, space.folder, space.machine ? null : home()]);
  const link = { session, cwd: folder, setup: setupText(setup) };
  await kanban(space, args.agent(link));
  try {
    const before = new Set(terminals().map((t) => t.address));
    run("terminal.open", { place: "right", argv: agentArgv({ session, resume, setup }), ...(folder ? { folder } : {}) });
    link.terminal = await appeared(space, session, before, cx);
  } catch (e) {
    await kanban(space, args.agent(old ? { ...old, session: old.id } : null));
    throw e;
  }
  await kanban(space, args.agent(link));
}

// Herdr splits in halves; the board gets more, or what the user left it.
async function setWidth(view, pane, total, cx) {
  for (const until = Date.now() + SETTLE; view.width >= total - 1 && Date.now() < until;) await cx.sleep(50);
  if (view.width >= total - 1) return;
  const px = Math.round(total - chatWidth(total / zoom(), shared(WIDTH)) * zoom() - view.width);
  if (Math.abs(px) > 4) run("pane.resize", { pane, direction: px > 0 ? "right" : "left", px: Math.abs(px) });
}

// Called when the board has a new width: after hiding the chat, what it grew by is the width the chat had.
export function keepWidth(view) {
  const from = view.hidFrom;
  if (!from) return;
  const px = Math.round((view.width - from.width) / zoom());
  if (px <= 0 && Date.now() < from.until) return;
  view.hidFrom = null;
  if (px >= LEAST && Date.now() < from.until) setShared(WIDTH, px);
}

// A board that closes because its space did: nothing would show its hidden chat again. The conversation
// is saved. When only the board's tab or Herdr closes, the chat goes on.
export async function endHidden({ space, board }, cx) {
  const { where, at } = chatHere(space, board?.agent);
  if (where !== "hidden") return;
  await cx.sleep(80); // the space is still listed at first; Herdr gives a closing view 250 ms
  if (!spaces().some((s) => s.id === space.id)) run("terminal.kill", { terminal: at });
}
