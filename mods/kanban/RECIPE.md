# Kanban: how it is put together

## Parts

- **The `kanban` command** (`services/kanban/kanban`) owns the boards. Every change, from an agent or
  from the mod, goes through it: it holds the rules, takes a lock and replaces the file in one step.
  `kanban ...` is an agent's side and works on the card linked to its session; `kanban board ...` is
  the user's side: when `CLAUDECODE` is set only the board's Kanban agent may use it (see below).
- **The hook** (`kanban hook`, in the same file) gets the events of every Claude session on standard input.
  `hook_event()` is the whole table of moves. `install.sh` adds it to `~/.claude/settings.json`; the events
  and their matchers are listed there.
- **The `/idea` skill** (`services/kanban/skills/idea/SKILL.md`) runs with `context: fork` in the background.
  Despite its name such a subagent does not see the conversation (checked with Claude Code 2.1.357, where
  `agent: fork` isn't an agent either), but `CLAUDE_CODE_SESSION_ID` is still the session's. So it reads the
  session's file with `kanban session-text`, whose format is Claude Code's own and can change.
- **`tabs.js`** finds the board's tab in a space, opens it, and goes back from it.
- **`images.js`** takes images from the clipboard and from drops, gives them to the command and draws them. See "Images".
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
  folder is kept with the link. `claude --resume <id>` finds a conversation from any folder (checked
  with Claude Code 2.1.355, after its worktree was removed), so `giveSession()` resumes in the card's
  project folder when the session's own folder is gone.
- **`github.js`** draws the linked repos and a card's issue, and runs `kanban board github check` when `checkDue()` in
  `board.js` says so. Everything else about GitHub is in the command (see "GitHub").
- **`chat.js`** is the pane of the Kanban agent beside the board.
- **`requests.js`** takes and carries out what the Kanban agent asks for (see "The Kanban agent").
- **`start.js`** draws what is asked about a session. The setups are in Herdr's shared values
  (`kanban.setup`: `plan`, `work`, `quick` and `agent`), so every board uses the same.
- **Starting**: `go()` in `main.js` handles every move. Entering Executing either asks (`asksToStart()`
  in `board.js`) or waits in `soon` for the undo time, with how it starts (`startHow()`: a new session,
  or its own if `workedBefore()`). A card that waits for others is only moved, with `--queue`. `putBack()` moves with `--undo`, so a taken-back start doesn't count. `give()` runs it, and puts the card back when it
  fails; closing the board puts waiting cards back too.
- **`board.js`** has no imports, so the tests run it without Herdr. `place()` mirrors `move_card()` in
  the command; change both together.
- **Accept** is in the command. `merge_first()` runs before the board's lock is taken, since hooks wait for that lock
  and have ten seconds: `merge_work()` fetches, merges and pushes what needs nobody, and otherwise returns why not. Then
  `accept_card()` decides under the lock: `work_problems()` says what still stands between a card's work and Done, and
  `clean_up()` deletes the branch and worktree. The hook (`finish()`) and Accept both use `work_problems()`, so the
  rule is in one place. `main.js` `accept()` calls `board accept` through `store.js` `acceptCard()`, starts or resumes
  the session, and asks about a card with no branch (`acceptDialog()`). Work committed straight on the target
  (branch == target) has nothing to merge or clean up: `work_problems()` only asks that the target is there and
  pushed, and `merging_text()` tells the session to push it and delete nothing. `kept_branch()` says whether a branch
  stays (the target, the default branch, the main checkout's branch); `clean_up()`, `work_problems()`, `merge_into()`
  and `merging_text()` all ask it. Such a branch only has to be merged into its target, and the target pushed.
- **Who merges** what Accept left: `mergesElsewhere()` in `board.js` is the one rule. A session in a worktree is refused
  git in the main checkout by Claude Code (don't work around that), so the card gets a new session. `mergeHow()` (both
  `accept()`s), `startHow()`, `startAs()`, the start dialog and `giveSession()` use it, and `giveSession()` gives no
  session of a card with `merging` a worktree. The new session has none, so it is the one that goes on after that.

## Secure cards

`services/kanban/secure/`, loaded by `secure()` in the command only when a card needs it: the hook runs too often to pay for it.

- **What runs:** a tab runs `kanban secure-run SPACE CARD claude ...` where another card's runs `claude ...`. Both ways to start a
  session ask for that prefix: `open()` in `session.js` (`kanban board secure ID`) and `open_session()` in the command. It
  is refused with the reason when Docker or a token is missing, so no session starts outside.
- **`secure-run`** holds the room's lock, makes the copies, writes the container's home, makes the container (`docker create`, once) and
  runs Claude with `docker exec -it`. Herdr sees Claude's status, because the terminal is passed through.
- **The way back to the card:** the container has no file of the host but its room. Its `kanban` sends arguments and input over a
  socket in the room to `Broker`, which runs the real command with `KANBAN_CARD` set: `may_see()` then hides all other cards. `board`
  is refused. Claude's hooks go the same way.
- **The end:** `docker exec` leaves its program running when it is killed. So the container's first process, `kanban hold`, keeps a connection to
  `Broker` open and ends with it, and the container ends too, also after a SIGKILL of `secure-run`.
- **When copies are made:** at each start until `begun` is in the room's `meta.json`. That is set when a session does the work
  (`at_work()`), and from then on only Accept or a conflict replaces them.
- **A git folder** gets a whole repository, also when it was a worktree. Uncommitted changes become a first commit there, `refs/kanban/start`
  points to it, and `replay()` leaves it out when the work is brought back. Merges are tried with `git merge-tree` in a bare repository that borrows the
  original's objects. The merge itself is `merge_work()`, as for any card.
- **A plain folder** is compared by size and times, and by content where these differ. `Plain.check()` finds what can't be written, and
  `Plain.bring()` writes with a rename for each file and takes everything back when one fails.
- **After a conflict** the mounted folders stay, and only what is in them is exchanged (`move_contents()`), so a running session goes on.
- `misplaced()` in `board.js` and `same_place()` in the command: a session from before the switch was changed isn't used again.

## A board's file

`{ version, space: { id, name, folder }, next, cards }`, `agent` (the Kanban agent) and `github` (the linked repos). `next` is the number of the next card, and the
order of `cards` is the order inside each column. A card has:

| Field | What it is |
|---|---|
| `id`, `title`, `description`, `project`, `column` | `project` is a folder on the board's machine, or null |
| `checklist` | `[{ text, done }]` |
| `images` | `[{ file, by, added }]`, see "Images"; a card from before them has none |
| `stuck`, `result`, `feedback` | why it is stuck, what the agent handed over, what you said when you sent it back |
| `session` | null, or `{ terminal, id, cwd, setup, worktree, linked, started }`: `id` is Claude's conversation, `cwd` the folder it was started in; `setup` and `worktree` are only shown; `started` is true when the board started it. The command keeps two more there: `look` (the first session of "Just do it") and `before` |
| `helpers` | the other linked sessions: the same fields, `parent` (the terminal of the linked session it comes from; null when linked by hand), `name`, and `background` (it stopped with work in the background) |
| `unlinked` | `[{ terminal, id }]`: what the user took off the card, so that it isn't linked again by itself |
| `asks` | `[{ id, name, note }]`: what a card in Stuck waits for, `id` null for the main session. `stuck` is its text. Empty when the user or the agent put the card in Stuck |
| `waiting` | null, or `{ said, at, helpers }`: the main session stopped, with `said` as its last message, while helpers may still work; `helpers` has the last message of each one that stopped since |
| `sessions` | every session the card has had, the current ones included: the same fields, `parent`, and `role` (`plan` while the card was in Ideas or Tasks, else `work`). Cards from before it have none: their `session` is the only one known. A session is known by its `id`, or by its `terminal` until it has one |
| `choice` | null, or `{ model, effort, why }`: what the session that does the work starts with |
| `full` | true when its sessions start with the full setup and not lean; missing on older cards, which counts as false |
| `secure`, `folders` | true when its sessions run in a container, and what is copied besides `project`. A session has `secure` when it was started that way |
| `copies` | null, or the room of a secure card, until Accept brought its work back |
| `redo` | why an accepted secure card is back in Executing; gone once it is in Review again |
| `quick` | null, or `{ phase, look, work, started, now, session, looked }`: it was started with "Just do it", see there |
| `unsure` | null, or why "Just do it" put it back in Ideas. It goes when the card leaves Ideas |
| `needs` | what it depends on: `[{ id, when, met, base, back, due, told }]`, see "Cards that wait for others" |
| `queued` | null, or `{ at, setup, now, starting, hold }`: it is in Executing, but its work hasn't started. `setup` is the model, effort and mode it starts with, `now` that you didn't want to wait, `starting` when a process claimed it, `hold` that the time to undo "Just do it" isn't over |
| `work` | null, or `{ branch, target, worktree, tip }`: what the session wrote about its git work; `tip` is the branch's last commit as last seen, so a branch that is gone can still be judged |
| `merging` | null, or why an accepted card is back in Executing (its work isn't merged, pushed and cleaned up yet) |
| `issue`, `chat` | null, or the GitHub issue it comes from and the session that plans it there, see "GitHub" |
| `createdBy`, `fromCard`, `fromSession`, `created`, `moved`, `history` | `createdBy` is `you` or `agent`; `fromCard` is the card whose agent filed it, `fromSession` the id of the Claude session it was filed from; both can be null |

Raise `VERSION` in the command and in `board.js` together when a change can't be read by the older one.
A new field like `sessions` needs no new version: the old board is read as it is, and the command adds the field
when it next changes the card.

## Model and effort by task

- `task` in the work settings means the card's own `choice`. `setupFrom()` in `board.js` and `saved_setup()` in the
  command read the settings in the same way (a test compares them): without `byTask` in `kanban.setup`, the model
  and effort for the work count as `task`, whatever was saved. `withSetup()` writes `byTask` with the first change of
  any setting, so a choice made after that stays.
- `forCard()` and `for_card()` put the card's choice in, as late as possible: a queued card keeps `task` in its
  `queued.setup`, so a later change of the card counts. `task` must never reach `claude --model`.
- A new model or effort without `--why` drops the reason, which was for the old choice.
- `next_text()` adds `HAIKU` (directions) for a main session at work whose link says that it was started with Haiku
  (`setup`, as `setup_text()` writes it). They are in the command only, so both ways to start a session have them.
- The rule for choosing the model is in `CHOOSE` (planning) and in `LOOK` ("Just do it"). Change both together.

## Lean sessions

- `LEAN` (in `board.js` and in the command; a test compares them) is what `claudeArgv()` and `open_session()` add unless
  the card has `full`: `--settings` with the settings as JSON, so that no file has to be on the card's machine, and
  `--no-chrome`. `--settings` is merged with the user's own. `agentArgv()` passes `full`, so the Kanban agent has it all.
- `MODEL_ENV` (in both too) is the version that Opus, Sonnet and Haiku mean: `ANTHROPIC_DEFAULT_*_MODEL` in the `env` of
  that same `--settings`, because Claude Code reads only one. With `full` it is all there is (`FULL`); `chat_argv()` takes
  it from `LEAN`. To change a version, change both files, and check the id with `claude -p --model ID hi`.
- Why: each start writes its skill descriptions and connectors to the cache again, 11-12k tokens of about 34k
  (measured with Claude Code 2.1.357 in card #23). Check with `/context` in a new session after a Claude Code update.
- The switch is read at each start and resume; nothing on the link says how a running session was started.

## "Just do it"

- The rules are in the command, under the same heading; the comment there says what each field of `quick` means.
- The board only moves the card, with `--quick --hold`, and after the time to undo runs `release`. The command
  starts both sessions through the queue (`queued`, `kanban launch`), so the handover needs no Herdr.
- **First session**: `next_text()` gives it `LOOK`. It is started with `--disallowedTools=Edit,Write,NotebookEdit`, in the
  project folder without a worktree. In auto mode Claude Code then also refuses edits through the shell. So it can't do
  the work later: its link has `look`, and `startHow()` and `start_queued()` give the work a new session.
- **Handover**: `kanban simple` refuses while something is missing on the card, sets `phase` to `work` and queues the
  card again. A queued card ignores the hook, so the end of the first session moves nothing. `close_look()` ends that
  session once the second one runs, unless its terminal runs something else.
- **Back to Ideas**: `not_simple()`, from the command, or from the hook when the session asks or stops without an
  answer. `stateOn()` shows "Needs you" while `unsure` stands and the session isn't working.
- **Not started**: `quick.started` is set when the work begins. Until then each move into Executing is marked
  `queued` in the history, so `worked_before()` doesn't count it, and moving the card to Executing begins its phase again.
- `look_task()` is also `lookTask()` in `board.js`; a test compares them.
- The hook ignores the main session for `STILL_PLANNING` seconds after a card whose work never began is moved to
  Executing, until a message comes: the end of what it said about the plan would move the card (`before` on the link).

## Cards that wait for others

- The rules are in the command, under the same heading; the comment there says what each field of `needs` means.
  `board.js` has the ones the board shows (`unmet()`, `waitText()`, `acceptAfter()`, `canNeed()`).
- **Queueing** is in `move_card()`: a move to Executing by the user or an agent, with something unmet. `--queue`
  queues in any case (the board shows a wait, so it won't start the session itself), `--now` and `--no-start` never.
- **Starting**: `Store.save()` runs `settle_needs()` and `is_due()`. When a card can go on, the lock's end starts
  `kanban launch SPACE`, a detached process, because the hook has only ten seconds. It claims a card under the
  lock (`starting`), so two of them never start the same one. A claim older than `START_LASTS` was cut off.
- **`open_session()`** runs `hc run --keep --no-parent` with the labels `herdr.space` and a new `herdr.tab`: Herdr
  shows such a terminal as a tab, at once or when it opens (checked with Herdr closed, hc 0.1.23). `--no-parent`
  matters: the hook runs inside another card's session, and the new one would end with it and become its helper.
  The tab has no name; `nameTabs()` in `main.js` gives it one. `wait_for_claude()` finds a start that failed.
- **Worktrees**: `giveSession()` asks `kanban board worktree ID` for a new work session, and `start_queued()` uses
  the same `prepare_worktree()`. Claude makes the worktree (`--worktree=NAME`), except when the work starts from
  another card's branch: then the command makes it at the place where Claude looks, and Claude uses it (checked
  with Claude Code 2.1.357).
- **`base`** is set when the work starts while the other card's branch is unmerged. It holds Accept
  (`hold_accept()`) and makes the card follow: `back`, then `due`, then `told`. It ends when the other one is Done.
- `work_task()`, `setup_text()`, `worktree_name()` and `worked_before()` are also in `board.js`;
  `tests/kanban/needs.test.cjs` compares them. Change both together.
- A queued card ignores the hook: a session that is linked then only planned it.

## Helpers

- A session's place is a *link*: `session` or one of `helpers`; `links()` gives them all. `own_card()` finds
  the link of the session that runs `kanban`, `hook_card()` the one of an event.
- **Children**: herdr-core keeps the `parent` of each terminal. `linked_above()` walks up from a terminal to the
  nearest linked one. `session_started()` asks it when a Claude starts, `adopt_children()` for those that run
  already: after a link, and when the main session stops (one started a moment before isn't linked yet).
- **A helper's conversation** is looked up through the terminal's foreground pid in `~/.claude/sessions`, since
  a helper isn't told anything and might not be heard of for long.
- **Waiting**: a hook hears of a session that stops, but not of one that is killed, and herdr-core types a note
  into the parent of a child that stopped, which wakes it a moment later. So the hook only writes `waiting`, and
  starts `kanban watch SPACE CARD`: one detached process for a card (a lock on `.watch-<space>-<card>`), which
  looks at the terminals every 3 s and moves the card once nobody has worked for `QUIET` seconds. It also drops
  the question of a helper that isn't blocked any more. It ends when there is nothing to wait for.
- Without herdr-core every helper counts as closed, and the card moves as if it had none.

## Closing the sessions of a card in Done

- `Store.save()` compares the board with the file it replaces (`entered_done()`), so every way into Done counts, and
  nothing about it is kept on the card. The lock's end starts `kanban close SPACE CARD MOVED`, a detached process
  like `kanban launch`: the hook has only ten seconds, and Herdr may be closed. The mod has no part in it.
- `Closing` looks at the card again before each `hc kill`. It stops when the card isn't in Done any more, or came
  back there since (`moved` differs).
- `state()` answers only for a terminal whose foreground Claude is a conversation of the card (`session_in()`), and
  that no other unfinished card and no Kanban agent holds. Only `idle` and `done` are closed.
- What works at the first look stays open. The exception is the main session when the hook moved the card: it reports
  `working` until its Stop hooks have ended, so it is looked at again for `SETTLES_IN` seconds.
- herdr-core ends the children of a terminal with it, unless they were started with `--outlive-parent`
  (`die_with_parent` in `hc get`). `ends_too_much()` keeps a terminal whose child is an agent that has to stay. The
  outermost terminals go first: herdr-core types a note into the parent of a child that ends, and an idle parent
  would go to work again.
- Checked with throwaway terminals (hc 0.1.23): `hc kill` closes the tab in Herdr, for a session started by the board
  and for a shell with Claude in it. A terminal with `--keep` isn't recovered after it. The detached process
  survives the end of the terminal whose hook started it.

## Sessions and erasing them

- `keep_session()` in the command records the linked sessions in `sessions` wherever a link changes: a
  link, a new conversation after `/clear`, unlinking, taking a session from another card. Nothing else writes
  `sessions`.
- `kanban board erase` removes from the card and from every card the sessions it erased. It checks each one
  on its own, in this order: the session is on the card; no other unfinished card holds it; it isn't a board's Kanban agent; Claude isn't running
  (`~/.claude/sessions/<pid>.json` names it, and the pid is alive). Then it erases only what Claude keeps of the
  conversation: `projects/<folder>/<id>.jsonl` and its folder, `file-history/<id>`, `session-env/<id>`, and
  `<tmp>/claude-<uid>/<folder>/<id>`. Never the project's memory, the prompt history, worktrees or branches.
- The mod ends a session before erasing it, and only when the terminal still runs that session's process
  (`hc get`'s foreground pid is the one in the list). Otherwise the terminal is left alone and the command
  reports the session as running.
- Herdr: `pane.close` ends the program in the pane and closes the pane, and closes the tab when it was the last
  one (checked with a throwaway tab). A Claude that ends leaves its shell in the tab, so a Claude that has ended
  still needs its pane closed.
- Agents can't erase: `board` is refused to them, and `erase` also to the Kanban agent. It deletes a card in Done,
  and the mod then erases what `ticksAtFirst()` ticks.

## The Kanban agent

- `agent` in the board's file is null, missing, or `{ terminal, id, cwd, setup, linked }`, like a card's link.
  `is_agent()` goes by the conversation, and by the terminal only while there is no `id`: a `claude -p` that the
  agent runs has its terminal. `agent_started()` (SessionStart) moves the record after `/clear` and on a resume.
- `agent_command()` and `board_command()` ask `agent_board()` first. `kanban_agent_command()` has what is different
  from the user's side: `AGENT_ACTIONS`, and what is asked of Herdr instead of done. The mod itself runs the plain
  commands, with `--by=agent` for the history.
- It can't have a card, and a session with an unfinished card can't become it. `link_child()` skips it.
- **Requests**: `ask_herdr()` writes `data/kanban/requests/<id>.new` and waits. `kanban board serve` takes it by
  renaming it to `.taken`, so two Herdrs can't both do it; `kanban board answer` writes `<id>.done`. A request
  that nobody took in `TAKEN_IN` seconds is taken back by unlinking it, so it can't be carried out after the
  agent was told that nothing happened. Both waits together stay below the 2 minutes that Claude Code gives a command.
- `serveRequests()` is called by the count in the sidebar and by every board that runs; `looks` lets one of them ask
  at a time. `serve` waits on the machine of the board, so a request starts at once there too. On a machine
  without a Kanban agent it returns at once and is asked again after `WITHOUT` ms, which must stay below `TAKEN_IN`.
- `startAs()` in `board.js` decides how a start goes, or refuses with the choices. It mirrors `asksToStart()` and
  `startHow()`, except that a card without a session just gets a new one.

### Its chat

- `chat.js` is all of it. `chatNow()` in `board.js` says where the agent is, from its record and Herdr's lists; `toggleChat()`
  acts on that. Hiding is `terminal.park` (the pane goes, the program stays) and showing is `terminal.keep` with
  `place: "right"`. That and `terminal.open` split the *focused* pane, so the board's pane is focused first.
- Claude is the terminal's own program there, so its pane closes when it ends. A terminal that herdr-core lost comes
  back as a shell with the same address: that is `left`, and its pane is closed before a new start.
- It is linked before it opens, like a card's session. `claude --resume` refuses a conversation in which nothing
  was said, so `saved` in the answer of `kanban board agent` decides between resuming and a new one.
- Its instructions are in two places. `AGENT_PROMPT` in `board.js` goes with `--append-system-prompt`, so it holds after `/clear`
  too: when to act and when to ask. `AGENT_NEXT` in the command is what `kanban` shows: the commands, and how to organize, review and start.
- Herdr splits in halves, so `setWidth()` moves the border once the board has its new width. The width the chat had is
  what the board grows by when it is hidden (`keepWidth()`), kept in the shared value `kanban.chat`.
- `terminal.park` finishes later and leaves the board without the keyboard, so `follow()` takes it when the chat is gone.
  Any change can come from the agent while the user types in the chat: what `load()` does must not take the keyboard.
- In `close()` a space that closes is still listed for a moment, so `endHidden()` looks again after 80 ms.

## GitHub

The fields of `github`, `issue` and `chat` are explained at the top of the GitHub parts of the command.

- **Accounts**: `GitHub` reads the logins from `gh auth status` and gives each call its account's token in `GH_TOKEN`, so
  the active account never changes. `look()` runs before anything is read or posted: it finds the account, and whether the repo is private *now*.
  A link keeps the repo's `id`, so another repo that takes over its name isn't used.
- **One check at a time** for a board (`one_check()`, a lock on `.github-<space>`). It talks to GitHub without the board's
  lock, and takes that only to save. The first check reads all open issues, later ones what changed since (`since`, ten minutes
  back, as clocks differ); a new rule reads all again.
- **"Just do it" by itself**: `import_issue()` marks the card (`issue.run`), and `run_issues()` starts it, outside the board's lock. `strangers()` asks who changed
  the text or the title, as GitHub lets whoever can write to a repo do that. `quick_off()` decides for the button and for this; `quickAllowed()` in board.js is the same.
- **A deleted issue** is in no list of GitHub's changes. So each check asks with one GraphQL query whether the issues of the open cards are still there (`missing()`), and
  then for each that isn't, why (`find()`): only a clear "deleted" (410) or another address flags the card.
- **Whose word counts** is `GitHub.may()` with one of the settings in `WHO`; `hears()` is "hears" or "approve". Read a setting with `who()`, never from the link: "all" that was
  chosen for a private repo doesn't count in a public one (`anyone`). `peopleOf()` in `board.js` is the same for the dialog, and a test compares them. `comments_of()` is the only way from comments to Claude, to `told` and to
  an agreement. Never pass a comment on by another way, not even its author's name.
- **The chat is not the card's `session`.** The board starts and resumes those with all tools. It is in `chat`, and in `sessions`
  with the role `chat`, so that it can be erased. `chat_argv()` has its limits: `--tools=` (no tools of Claude Code),
  `--setting-sources=` (no settings, hooks, allowed tools, plugins or CLAUDE.md of the user), `--strict-mcp-config` with `kanban issue-chat` as
  the only server. Checked with Claude Code 2.1.358: the session lists only those tools. The flags count for one start, so every resume goes
  through `open_chat()`.
- It runs **without `--keep`** and without a shell after it: herdr-core brings a lost terminal back with Claude's own
  resume command, which has none of those limits.
- **Nothing that was written on GitHub is typed or put on a command line.** The chat is told that there is something new, and reads it with
  `read_issue`. Messages to other sessions name a card with `called()` (in the command and in `board.js`), lists for agents with `title_of()`.
- The code comes out of git at `origin`'s default branch (`git cat-file`, `grep`, `ls-tree`), not from the folder: there are
  files in it that aren't on GitHub, such as `.env`. `code()` checks that the folder is still that repo.
- Claude Code tells every session the user's email address. `public_text()` takes it out of what is posted, with paths, calls to people who aren't
  in the issue, and pictures (their address could carry something out of a private repo). In a result `#7` is a card, so it is kept from linking.
- **After the agreement** `chat.cut` is the last comment that counts. `more_context()` moves it, `take_answers()` takes answers to `question`, and both only ever pass on what
  `counted()` or `decides` lets through. `more` on a card means that its session has to be told; `tell_news()` does it once, as each failed start would leave a tab behind.
- **`kanban ask`** only saves the question; `send_questions()` posts it from the detached process or the next check. While it waits, the hook leaves the card in Stuck
  until somebody writes to the session. In the container it works because `ask` is in `AGENT_COMMANDS` of `secure.py`.
- **The Status in GitHub Projects**: `send_status()`, after the results. `status_of()` makes one state of all cards of the issue. It asks with every account,
  as a project of an organization can be open to another one than the repo. A missing scope isn't tried again until the card moves.
- **Planning again** touches only cards in Ideas. `chat.fixed` has the others as Claude last read them; when that changed, `post_plan` is refused, or a part would be there twice.
- **Secure from the start**: `import_issue()` sets `secure`, and `write_plan()` copies it, with `folders`, from the card that came in to those it adds. A
  new plan leaves the switch of the cards that are there. The chat itself isn't in the container: it has no tools that would need one.
- **The agreement** is found by `agrees()` in the command, never by Claude, and only after the comment with the plan. Claude's own comments start with
  `MARK`, so it can't agree by itself. The mark in someone else's comment is another board's Claude: that isn't heard, or the two would answer each other without end.
- **Done**: `move_card()` writes `issue.report`, and `Store.save()` starts `kanban report SPACE`, so Accept doesn't wait for GitHub. `tried` is
  saved before a result is posted. If no answer came, the next try looks for the comment by its mark first.
- Texts from GitHub and from the chat don't go through `text_arg()`: one that is just `-` would be read from standard input.

## Images

- **The files** are in `data/kanban/images/<space>/<card>/`, next to `boards/`; a card's `images` has { file, by, added }. A file never
  changes: its name has a random part. `Store.save()` deletes what a card has no more (`sweep_images()`), so nothing else deletes them.
  The folder of a card that is still there stays, also empty: a container has it mounted, and would not see a new one.
- **`image()` draws only files below the app's folder.** So a card being typed has copies in `data/kanban/incoming/`, and the images of another
  machine's cards are copied to `data/kanban/seen/` (`fetchShown()`; unused ones go after 30 days).
- **`exec()` has no input and returns text**, so a file goes to and from another machine through `hc exec -i --on` in a shell (`HC` in `store.js`).
  `kanban board image ID add --stdin NAME` and `image ID cat FILE` are its other end.
- **The clipboard:** `paste_other` says that a paste had no text, not what it had, and Herdr's `feedbackPasteImage()` works only in its own form.
  So `PASTE` in `images.js` asks PowerShell (WSL), `wl-paste` or `xclip`.
- **A secure card** has its folder read-only at `/kanban/images`, and `image_path()` gives that path to its session. Its session must never
  attach a file: the command runs outside the container and would read the user's files. `images_given()` refuses it.

## Rules that are easy to break

- The command is installed on each machine by hand. A machine with an older one refuses what it doesn't
  know, so install it everywhere after changing it.

- Selecting a tab whose only pane is a mod gives the mod no keyboard: `follow()` takes it when the tab
  appears, unless something is being typed.
- `tell()` types only while the agent reports a status: after it ends the text would run in the shell it
  leaves, and while it asks something the text would answer that.
- `hc send --if` compares herdr-core's status, not Herdr's, and knows only idle and working. The core
  says `done` for an agent that finished while nobody looked, even when Herdr says `idle`, so `tell()`
  reads the core's status (`hc get`) and sends a `done` one without `--if` (`sendCheck()`).
- `hc send` holds the text while the person types in that terminal, until `draft_wait` after their last
  key (`~/.config/herdr-core/config.toml`, default 60 s). A send normally takes about a second, so one
  that takes over 3 s shows as "held" on the card (`awaitSend()`). `hc keys` doesn't count as typing.
- "Starting" ends with time, so `follow()` compares the sessions' states and redraws.
- `--allowedTools=` needs the `=`: without it, Claude takes the first message for another tool.
- `CLAUDECODE` is unset before running the command, since Herdr may have been started by an agent.
- Texts are passed with a space after them, and after `--` when they are an argument of their own: a text like
  `-x` would be read as an option, and a lone `-` as standard input. The command strips the space.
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
- Git runs only where it has to: the hook asks git only when a card with `merging` stops. Reading uses
  local git alone (no fetch, no push); `GIT_TIMEOUT` is 8 s, inside the hook's 10 s. The fetch gets `FETCH_TIMEOUT`
  (20 s), and a merge, a push and the clean-up get `MERGE_TIMEOUT`, so they run before the board is locked (`merge_first()`, `clean_first()`): never under its
  lock. `ACCEPTS_IN` in `store.js` has to be longer than all of them.
- **Only `merge_work()` fetches**, once for each Accept, before it judges. Never `work_problems()`, which the hook uses
  too. What the fetch says is ignored: without a network Accept goes on with the last known state, and origin still
  refuses a push or a delete that would lose something. No `--prune`: it would remove other refs of the user, and
  `clean_up()` handles a branch that is gone there.
- A fetch alone changes nothing for a branch merged on origin, as `work_problems()` judges "merged" by the *local*
  target. So `fast_forward()` brings that up to origin first, but only when the work isn't merged here and nothing
  else is wrong. It is as careful as `merge_into()` (`folder_to_merge_in()` and `files_in_the_way()` are shared). A
  target that went both ways is left to a session: a merge here would put two in one push that nobody looked at.
- Accept deletes the branch on origin only with `--force-with-lease` on the commit that was judged, so what somebody
  pushed there since stays. When it is gone there already, only the local copy of the ref is removed.
- A text that is `-` is read from standard input before the board is locked (`main()`).
- `git()` never asks for anything: no input, and a session of its own, so ssh finds no terminal for a password. A git
  that takes too long gets SIGTERM with all it started: killed at once, it would leave `index.lock` behind.
- **What a merge by Accept must not do** (checked with git 2.43): `merge.autostash` would stash the user's changes, so
  `--no-autostash`. Git refuses to overwrite changed and new files, but overwrites *ignored* ones without a word,
  also with `--no-overwrite-ignore`: `is_taken()` looks for them first. Only a merge that `merge_into()` began is
  aborted: nothing was under way before, and `MERGE_HEAD` is the branch's commit. That keeps local changes.
- One Accept merges at a time on a machine (`Store.accepting()`, a lock on `.accept`), so two never meet in one folder.
- Accept is the only path that deletes anything in git. It deletes caches and nothing else, by checking
  `tree_state()` first; `worktree remove --force` is safe only after that check.
- `work_problems()` judges "merged" by the branch's commit when the branch exists, else by `work.tip`.
  Accept writes `tip` before it judges, and `kanban edit --branch` writes it too; the session is told to
  write it again before it deletes the branch.
- A card can name main as its branch: with main as the target too (committed straight on it), or with
  another target. `clean_up()` must return before it does anything then: it would delete main on origin, a
  linked worktree of main and main itself. It asks `kept_branch()` itself, so don't rely on
  `work_problems()` to keep such a card from it. The names main and master are always kept, because a
  repository can be without `origin/HEAD`.

## Checks

```sh
node --test tests/kanban/*.test.cjs tests/smoke/*.test.cjs
python3 -I -m unittest discover -s tests/kanban     # test_accept.py and test_needs.py: real git repositories
herdr-app check mods/kanban
```
