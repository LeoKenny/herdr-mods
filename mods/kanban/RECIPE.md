# Kanban: how it is put together

## Parts

- **The `kanban` command** (`services/kanban/kanban`) owns the boards. Every change, from an agent or
  from the mod, goes through it: it holds the rules, takes a lock and replaces the file in one step.
  `kanban ...` is an agent's side and works on the card linked to its session; `kanban board ...` is
  the user's side and is refused when `CLAUDECODE` is set.
- **The hook** (`kanban hook`, in the same file) gets the events of every Claude session on standard input.
  `hook_move()` is the whole table of moves. `install.sh` adds it to `~/.claude/settings.json`; the events
  and their matchers are listed there.
- **`tabs.js`** finds the board's tab in a space, opens it, and goes back from it.
- **`store.js`** reads the board (the file here, `kanban board ls` on another machine) and runs
  `kanban board --json` for changes.
- **`main.js`** is one `View`. As an overlay (`mod.open`) it is only a launcher: `toggleBoard()` goes to
  the board's tab, or makes it, and the overlay closes. In a tab it is the board of the space in its
  props. `follow()` notices when its tab is shown, `load()` reads the board, `change()`
  shows a change at once and queues its command. While commands are pending, what is read is ignored.
- **`waiting.js`** is the same mod with the props `{role: "side"}` (the row) and `{role: "waiting"}` (its
  list). It runs `kanban board waiting` once per machine every 20 s. What it read is shared by all copies
  in the module, and a change made on a board asks for a new count.
- **`session.js`** picks the conversation's id itself (`claude --session-id`), links it to the card, and
  only then opens the tab: the agent may run `kanban` before the terminal is known. The terminal is
  found by that id in `terminals()`, because `run("tab.new")` returns nothing, and linked after it. The
  folder is kept with the link, since `claude --resume` finds a conversation only from its folder (or,
  for one in a worktree, from its repository).
- **`start.js`** draws what is asked about a session. The setups are in Herdr's shared values
  (`kanban.setup`: `plan` and `work`), so every board uses the same.
- **Starting**: `go()` in `main.js` handles every move. Entering Executing either asks (`asksToStart()`
  in `board.js`) or waits in `soon` for the undo time. `give()` runs it, and puts the card back when it
  fails; closing the board puts waiting cards back too.
- **`board.js`** has no imports, so the tests run it without Herdr. `place()` mirrors `move_card()` in
  the command; change both together.

## A board's file

`{ version, space: { id, name, folder }, next, cards }`. `next` is the number of the next card, and the
order of `cards` is the order inside each column. A card has:

| Field | What it is |
|---|---|
| `id`, `title`, `description`, `project`, `column` | `project` is a folder on the board's machine, or null |
| `checklist` | `[{ text, done }]` |
| `stuck`, `result`, `feedback` | why it is stuck, what the agent handed over, what you said when you sent it back |
| `session` | null, or `{ terminal, id, cwd, setup, worktree, linked }`: `id` is Claude's conversation, `cwd` the folder it was started in; `setup` and `worktree` are only shown |
| `createdBy`, `fromCard`, `created`, `moved`, `history` | `createdBy` is `you` or `agent`; `fromCard` is the card whose agent filed it |

Raise `VERSION` in the command and in `board.js` together when a change can't be read by the older one.

## Rules that are easy to break

- The command is installed on each machine by hand. A machine with an older one refuses what it doesn't
  know, so install it everywhere after changing it.

- Selecting a tab whose only pane is a mod gives the mod no keyboard: `follow()` takes it when the tab
  appears, unless something is being typed.
- `tell()` types only while the agent reports a status: after it ends the text would run in the shell it
  leaves, and while it asks something the text would answer that.
- "Starting" ends with time, so `follow()` compares the sessions' states and redraws.
- `--allowedTools=` needs the `=`: without it, Claude takes the first message for another tool.
- `CLAUDECODE` is unset before running the command, since Herdr may have been started by an agent.
- Texts are passed with a space after them: a text like `-x` would be read as an option, and a lone
  `-` as standard input. The command strips the space.
- A text area types the line break of Ctrl-Enter before reporting it; `textArea()` takes it back.
- A card answers a drag before its column does (`stop_propagation` in `dragOver`).
- Herdr keeps its own `store-*.json` files in `data/kanban/`, so boards are in `boards/` below it.

- The hook must not print or fail: on some events that reaches the session. `run_hook()` sees to it.
- The hook finds a card by the conversation, not by the terminal: a `claude -p` that a session runs has
  the same terminal. After `/clear` the card goes to the new conversation (`SessionStart`).
- A tool that was allowed and then fails sends `PostToolUseFailure`, not `PostToolUse`. A denied one and Esc
  send only `Interrupt`, which moves nothing.
- The question and answer of the agreement are in the command and in `planTask()`; a test compares them.
- The hook runs after every tool call, so what it imports counts (about 70 ms in all).

## Checks

```sh
node --test tests/kanban/*.test.cjs
python3 -I -m unittest discover -s tests/kanban
herdr-app check mods/kanban
```
