// The Claude sessions of a card, and erasing the chosen ones. The list opens from the Sessions button
// of a card in Done, and from the trash button of a card that has sessions. Confirming ends the chosen
// Claude sessions and closes their panes; the `kanban` command then erases what Claude kept of them.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, exec, panes, agents } from "herdr";
import { args, address, STATES, ago, folderName, keyOf } from "./board.js";
import { kanban } from "./store.js";
import { icon, button, dialog, tint } from "./ui.js";

const small = (t, text) => div().text_size(11).text_color(t.dim).whitespace_normal().child(text);

// How a session is doing now: the status of the agent in its terminal, or closed.
export function rowState(view, row) {
  const at = row.terminal && address(view.space, row.terminal);
  const agent = at && agents().find((a) => a.address === at);
  return agent ? agent.status : "closed";
}

// Opens the list of a card's sessions, read by the command on the space's machine.
export async function loadSessions(space, card) {
  return kanban(space, args.sessions(card.id));
}

// The foreground program of a terminal: the pid of its Claude, if it runs one.
async function foregroundPid(space, terminal) {
  try {
    const r = await exec("hc", ["get", terminal, "--json"], { on: space.machine, timeout: 5_000 });
    return JSON.parse(r.stdout)?.foreground?.pid ?? null;
  } catch {
    return null;
  }
}

// Ends one chosen session: its Claude, and its pane when the pane is that session's. A terminal that
// now runs something else is left alone; the command then reports the session as still running.
async function endSession(space, row) {
  if (!row.terminal) return;
  const at = address(space, row.terminal);
  const pane = panes().find((p) => p.terminal === at);
  if (row.running) {
    if ((await foregroundPid(space, row.terminal)) !== row.pid) return;
    if (pane) run("pane.close", { pane: pane.pane });
    else run("terminal.kill", { terminal: at });
  } else if ((row.current || row.helper) && pane) {
    run("pane.close", { pane: pane.pane });  // Claude has ended; its shell would stay in the tab
  }
}

// Ends and erases the ticked sessions. Returns what was erased and what wasn't, and why.
export async function eraseTicked(space, card, rows, ticked, cx) {
  const chosen = rows.filter((r) => ticked.has(keyOf(r)));
  if (!chosen.length) return { erased: [], failed: [] };
  for (const r of chosen) await endSession(space, r);
  if (chosen.some((r) => r.running)) await cx.sleep(1500); // Claude takes a moment to end
  const keys = chosen.map((r) => r.id || r.terminal);
  const answer = await kanban(space, args.erase(card.id, keys));
  return { erased: answer.erased, failed: answer.failed };
}

// The checkbox of a row. A row held by another unfinished card can't be ticked.
const box = (t, on, blocked) => h_flex().size(17).flex_none().items_center().justify_center().rounded(5).border_1()
  .border_color(blocked ? t.border : on ? t.working : t.input)
  .when(on && !blocked, (el) => el.bg(tint(t.working, "33")).child(icon("check", 12, t.working)));

function row(view, t, r) {
  const d = view.sessionsDlg, key = keyOf(r), held = !!r.holder || r.agent, on = d.ticked.has(key);
  const { text, color } = STATES[rowState(view, r)];
  const who = [r.role === "plan" ? "Planning" : "Work", r.child ? "started by a session" : r.started ? "started by the board" : "linked by hand",
    r.current ? "main" : r.helper ? "helper" : null].filter(Boolean).join(" · ");
  const detail = r.agent ? "This is the board's Kanban agent, so it stays." : held ? `Card #${r.holder} isn't finished, so this session stays.`
    : [r.cwd ? folderName(r.cwd) : null, r.linked ? `linked ${ago(r.linked)}` : null].filter(Boolean).join(" · ");
  return h_flex().id(`kb-session-${key}`).flex_none().min_h(48).px(10).py(6).gap(10).items_center().rounded(8).border_1()
    .border_color(on && !held ? tint(t.working, "66") : t.border)
    .when(!held, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        if (on) d.ticked.delete(key); else d.ticked.add(key);
        cx.notify();
      }))
    .child(box(t, on, held))
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(div().truncate().child(who))
      .child(small(t, detail)))
    .child(div().flex_none().text_size(11).text_color(color(t)).child(text));
}

export function sessionsDialog(view, t) {
  const d = view.sessionsDlg, card = view.card(d.id);
  if (!card) return div();
  const count = d.rows.filter((r) => d.ticked.has(keyOf(r))).length;
  const finish = (cx) => { view.sessionsDlg = null; view.handle.focus(); cx.notify(); };
  const erase = (cx, then) => view.eraseSessions(card, cx, then);
  const failedBefore = d.failed.length > 0;
  const failed = d.failed.length ? v_flex().flex_none().p(10).gap(4).rounded(8).border_1().border_color(tint(t.blocked, "66"))
    .bg(tint(t.blocked, "12"))
    .child(div().text_size(12).font_semibold().text_color(t.blocked).child("Not deleted"))
    .children(d.failed.map((f) => small(t, `${f.session}: ${f.reason}`))) : null;
  const buttons = d.deleting
    ? [
      button(t, { id: "kb-sessions-both", label: count ? "Delete the card and its sessions" : "Delete the card", name: "trash", color: t.blocked, on: true,
        run: (cx) => erase(cx, "card") }),
      ...(failedBefore ? [] : [button(t, { id: "kb-sessions-card", label: "Delete only the card", run: (cx) => view.remove(card, cx) })]),
    ]
    : [button(t, { id: "kb-sessions-go", label: "Delete sessions", name: "trash", color: t.blocked, on: true,
      run: (cx) => erase(cx, null) })];
  return dialog(t, "kb-sessions", 560, [
    v_flex().gap(2).child(div().text_size(15).font_semibold().child(d.deleting ? "Delete the card" : "Delete sessions"))
      .child(div().text_color(t.muted).truncate().child(`#${card.id} ${card.title}`)),
    small(t, "Confirming ends Claude in each ticked session, closes its tab and erases its saved conversation. "
      + "This can't be undone. What is written on the card stays."),
    d.busy ? small(t, "Working…")
      : d.rows.length ? v_flex().gap(6).children(d.rows.map((r) => row(view, t, r)))
        : small(t, "This card has no sessions."),
    ...(failed ? [failed] : []),
    h_flex().gap(8).items_center().flex_wrap()
      .child(div().flex_1().text_size(11).text_color(t.dim).child(count ? `${count} ticked` : ""))
      .children(d.busy ? [] : buttons)
      .child(button(t, { id: "kb-sessions-cancel", label: "Cancel", run: finish })),
  ]);
}
