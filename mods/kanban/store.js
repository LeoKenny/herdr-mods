// The board of one space: read from its file here, through the `kanban` command on another machine,
// and always changed through that command.

import { exec, readTextFile, appHome } from "herdr";
import { readBoard, localId } from "./board.js";

export const BOARDS = () => `${appHome()}/data/kanban/boards`;
const MISSING = 127;
// CLAUDECODE is unset because the command refuses `board` to agents, and Herdr itself may have been
// started from an agent's terminal.
const RUN = `unset CLAUDECODE; k="$HOME/.local/bin/kanban"; [ -x "$k" ] || exit ${MISSING}; exec "$k" board "$@"`;

// Runs `kanban board` for a space, on its machine. Rejects with what the user should read.
export async function kanban(space, args) {
  const r = await exec("sh", ["-c", RUN, "kanban", `--space=${localId(space)}`, "--json", ...args], { on: space.machine });
  if (r.code === MISSING) {
    throw new Error(`The kanban command isn't installed on ${space.machine ?? "this computer"}. Run services/kanban/install.sh there.`);
  }
  let answer = null;
  try { answer = JSON.parse(r.stdout); } catch {}
  if (answer?.error) throw new Error(answer.error.message);
  if (r.code !== 0 || !answer) throw new Error(r.stderr.trim().split("\n").pop() || `kanban ended with code ${r.code}`);
  return answer;
}

export async function loadBoard(space) {
  if (space.machine) return kanban(space, ["ls"]);
  return readBoard(await readTextFile(`${BOARDS()}/${localId(space)}.json`));
}

// Every change also keeps the space's name and folder in its board.
export const change = (space, args) =>
  kanban(space, [`--name=${space.name ?? ""}`, `--folder=${space.folder ?? ""}`, ...args]);
