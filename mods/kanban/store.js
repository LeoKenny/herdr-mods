// The board of one space: read from its file here, through the `kanban` command on another machine,
// and always changed through that command.

import { exec, readTextFile, appHome } from "herdr";
import { readBoard, localId } from "./board.js";

export const BOARDS = () => `${appHome()}/data/kanban/boards`;
const MISSING = 127;
// CLAUDECODE is unset because the command refuses `board` to agents, and Herdr itself may have been
// started from an agent's terminal.
const RUN = `unset CLAUDECODE; k="$HOME/.local/bin/kanban"; [ -x "$k" ] || exit ${MISSING}; exec "$k" board "$@"`;

// exec() gives a program no input and returns text, so a file goes through hc, which passes bytes as they are.
export const HC = `PATH="$PATH:$HOME/.local/bin"; f=$1; shift; hc exec --timeout=300`;

// Runs `kanban board` on a machine, with a file of this computer as its input if one is given. Rejects with what
// the user should read.
export async function runOn(machine, args, timeout = 30_000, input = null) {
  const command = ["-c", RUN, "kanban", "--json", ...args];
  const r = input ? await exec("sh", ["-c", `${HC} -i --on "$@" < "$f"`, "sh", input, machine, "sh", ...command], { timeout })
    : await exec("sh", command, { on: machine, timeout });
  if (r.code === MISSING) {
    const e = new Error(`The kanban command isn't installed on ${machine ?? "this computer"}. Run services/kanban/install.sh there.`);
    throw Object.assign(e, { missing: true });
  }
  let answer = null;
  try { answer = JSON.parse(r.stdout); } catch {}
  if (answer?.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
  if (r.code !== 0 || !answer) throw new Error(r.stderr.trim().split("\n").pop() || `kanban ended with code ${r.code}`);
  return answer;
}

export const kanban = (space, args, timeout, input) => runOn(space.machine, [`--space=${localId(space)}`, ...args], timeout, input);

// Copies an image of a card on another machine to a file here.
export async function fetchImage(space, id, file, to) {
  const r = await exec("sh", ["-c", `${HC} --on "$@" > "$f.part" && mv "$f.part" "$f"`, "sh", to, space.machine,
    "sh", "-c", RUN, "kanban", `--space=${localId(space)}`, "image", String(id), "cat", file], { timeout: 300_000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `hc ended with code ${r.code}`);
}

// The cards in Review and Stuck of every board on a machine; none where the command isn't installed.
export async function loadWaiting(machine) {
  try { return await runOn(machine, ["waiting"], 10_000); } catch (e) {
    if (e.missing) return [];
    throw e;
  }
}

export async function loadBoard(space) {
  if (space.machine) return kanban(space, ["ls"]);
  return readBoard(await readTextFile(`${BOARDS()}/${localId(space)}.json`));
}

// Accept of a card in Review: the command's answer is the card as it is then. `mode` answers a card
// with no branch: "check" or "just". It rejects with code "no-branch" when it needs that answer.
// It fetches, merges and pushes, each with a limit of its own (FETCH_TIMEOUT and MERGE_TIMEOUT in the command), maybe after another Accept.
const ACCEPTS_IN = 600_000;
export const acceptCard = (space, id, mode, by = "you") =>
  kanban(space, [`--name=${space.name ?? ""}`, `--folder=${space.folder ?? ""}`, "accept", String(id), ...(by === "you" ? [] : [`--by=${by}`]), ...(mode ? [`--${mode}`] : [])], ACCEPTS_IN);

// What the `failed` of a change returns when it shows the reason itself, so that no notification does.
export const SHOWN = Symbol("shown");

// Every change also keeps the space's name and folder in its board.
export const change = (space, args, timeout, input) =>
  kanban(space, [`--name=${space.name ?? ""}`, `--folder=${space.folder ?? ""}`, ...args], timeout, input);
