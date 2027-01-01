# Kanban

A task board for each Herdr space, shared by you and the agents working there. Six columns: Ideas
(still to discuss), Tasks (agreed), Executing, Stuck, Review and Done. The order in a column is the
priority.

It is a tab of the space. Open it with the command palette ("Kanban board"), or bind a key in
`keys.json`: `"alt-b": "mod.open:kanban"`. The key goes to the space's board, opening its tab the first
time; on the board it goes back to the tab you came from.

The board is always the first tab of its space, in the sidebar and in the tab bar, so `ctrl-1` opens it
(`tab.select:1`). A tab you drag before it goes back behind it. A board you haven't looked at since Herdr
started is kept first by the count in the sidebar (below), so without that block only once you open it.

- **Drag** a card to another column or another place. Moving one to Stuck asks why; sending one back
  from Review asks what is missing. Both notes can be left empty.
- **Click** a card to edit it: title, project folder, description (Markdown) and steps.
- **Images:** paste one (Ctrl-V) or drop image files while you type a new card, or on the open card. See "Images" below.
- **Plan with Claude** (in a card in Ideas or Tasks, or the speech bubble on an idea) opens a Claude
  session in a new tab, in the card's project folder. It asks you questions and writes what you decide
  on the card: title, description, project and steps. It doesn't start the work. The card then shows
  whether the session is working or waiting for you, takes you to it, and can resume it once closed.
- **Just do it** (the lightning bolt on an idea, a button in its open card and in the field of a new idea)
  has Claude do a simple card without planning it with you. See "Just do it" below.
- **Executing starts the work.** Moving a card there starts a new session for the work, with the work
  settings; the session that planned it stays as it is. A card that was worked on before goes on in its
  session instead, resumed if it is closed. For 5 seconds you can undo; a move you undo, or a start that
  fails and puts the card back, doesn't count as started. While you type in a session that is told to go
  on, the message waits until you stop (hc's `draft_wait`, 60 seconds after your last key unless set
  lower), and the card says so. If there is something to choose, a dialog asks first: start a new
  session, go on in its session, use one that is running, or do it yourself. Work sessions open behind the board.
- **Every new work session in a git repository gets its own worktree**, also when nobody else works in the
  folder (the branch is shown on the card, and Accept merges it, see below). Without git, and for a session
  that goes on in the folder it has, the board warns when another card is being worked on there.
- **Cards can wait for other cards** and then start by themselves. See "Cards that wait for others" below.
- **GitHub** (top right) links repos, whose open issues become cards in Ideas. See "GitHub issues" below.
- **Agent** (top right) opens the Kanban agent, a Claude chat beside the board that does with the cards what
  you ask in plain words. See "The Kanban agent" below.
- **Sessions** (top right) sets the model, effort and permissions, separately for planning, for work, for "Just do
  it" and for the Kanban agent. The settings for work are also in the start dialog. They are kept for the next time;
  Default is what your Claude Code settings say. A running session keeps the settings it was started with.
- **Model and effort by task**, and the **full setup** that a card's sessions can have: see below.
- **Link a running session** in a card gives it to an agent that is already working in the space, and
  tells it to plan or do the card. A session has one unfinished card at a time. A board works only with
  the sessions of its own space, not with those of other spaces or machines.
- **Link another session** in a card that has one adds a helper: a second, third session that works on the
  same card. See "Several sessions on a card" below.
- **Review** cards have Accept and Send back. A card sent back goes to the top of Tasks.
- **Accept** merges, pushes and cleans up the card's work, or has a session do it when something needs a person
  (see "Accept" below). Dragging a card from Review to Done does the same.
- **Entering Done closes the card's sessions**, however the card gets there: Claude ends and its tab closes. See
  "Sessions of a card that is Done" below.
- **Done** shows the last 7 days; a button shows the rest. A card in Done has **Delete card** on its
  tile (it shows the list below first when the card has sessions, else deletes the card at once), and
  **Delete sessions** on its tile and in its panel while it has a session that can be deleted: not when it
  has none, or when unfinished cards hold all of them.
- **Delete sessions** opens every Claude session the card has had: the planning one and the work, started
  by the board, by one of its sessions or linked by hand, and how each one is doing now. The board's own
  sessions and the ones they started are ticked; those linked by hand and what they started, and those working
  or waiting for an answer, are not. A session that another unfinished card
  holds is shown but can't be ticked. Confirming ends Claude in each ticked session, closes its pane (and its
  tab, if nothing else is in it) and erases its saved conversation. That can't be undone, and the dialog says
  so. What is written on the card stays. If a session can't be erased, the others still are, and the dialog
  says which one and why.
- **Deleting a card** (trash) that has sessions opens the same list first, in any column; nothing is ticked
  unless the card is in Done. You can delete the card with its ticked sessions, or only the card. A card whose
  sessions failed to delete is not deleted.
- **In a narrow board** the buttons at the top have only their icons, and an open card takes the place of the
  columns until you close it.
- **Keys:** `n` new idea, `/` search, Esc closes one thing at a time, Ctrl-Enter confirms a long text.

**The count in the sidebar** shows how many cards are in Review and Stuck, over all spaces and machines.
A click lists them by space, and a click on one goes to it on its board. Each machine is asked every 20
seconds; one that is offline is named, and one without the command is left out. To have it, add this
block to the sidebar in your layout (`layouts/<name>.json`):

```json
{ "id": "kanban-count", "type": "block", "content": { "mod": "kanban", "props": { "role": "side" } }, "size": { "px": 32 } }
```

## On the phone (Collie)

[Collie](https://github.com/AltanS/collie) shows terminals, so it shows the cards' sessions but not the board,
which is a mod. `collie/kanban` is a Collie *trick* (experimental in Collie, tested with 1.33.3) that draws the
boards on the phone, without a fork:

- the boards of this computer and of the machines added to `hc`, their columns and cards, and the count of those
  in Review and Stuck. The columns are lists under each other: a tap on a name folds or opens one, and each board keeps
  its folds. Cards in Review have Accept there, too;
- Plan, Just do it, Start, Resume, Accept, Send back, moving, steps, what a card waits for, and deleting;
- a card's model, effort, full setup, secure switch, texts, project and branches; the Sessions settings of this
  computer; the GitHub links of a board. What is chosen has a check mark.

Install it on the computer where Collie runs (in a crew, the lead):

```sh
mkdir -p ~/.config/collie/tricks && cp -r mods/kanban/collie/kanban ~/.config/collie/tricks/
collie tricks on && collie trick on kanban
collie asks on      # text is typed as an answer in Asks; this also adds Collie's walky-talky skill to Claude and Codex
```

Then open **Kanban** in the bar at the bottom of Collie. Text is typed in **Asks**, beside it: the question appears
there after a few seconds. To update, copy the folder again and run `collie trick on kanban`. An agent can also
propose it with `collie trick propose mods/kanban/collie/kanban`, for you to approve on the phone; Collie refuses that for
more than 42 KB, and counts the removed lines of an update, too.

A card has **Open its session** when Collie shows that session, so for the cards of another machine that machine has
to be in the crew, under the name it has in `hc` (`collie crew join … --label NAME`). A member has no address of its
own. To keep one that works while the lead is off, leave its Collie alone and let a second instance join
(`collie docs multiplexers`, "Two instances on one machine"), with `COLLIE_HOST` set to its Tailscale address.

- What starts a session (Plan, Start, Resume, a merge that needs one) and the Sessions settings are carried out by
  this mod, so herdr-app has to be open, with this version of the mod.
- Anyone with a paired phone can accept (merge and push) and start work, as you can.
- Accept runs without your SSH agent: a push that needs it fails, and a session finishes the merge.
- Not there: drag and drop (use To the top), linking a running session, helpers, a secure card's changes and extra
  folders, deleting a card's conversations, and the Kanban agent (open its terminal instead).

## Images

A card or an idea can have images: PNG, JPEG, GIF or WebP, up to 20 MB each.

- **Paste** with Ctrl-V, in the field of a new card or with a card open. In WSL that takes the clipboard of Windows, also
  image files copied in Explorer; on Linux it needs `wl-clipboard` or `xclip`. Text on the clipboard is pasted as text. On a Mac, drop files instead.
- **Drop** image files on the field of a new card or on the open card. WSL gets no drops from Windows; copy and paste the files there.
- **The open card** shows them small. A click shows one large, the cross removes it. The card on the board says how many it has.
- **Agents** find the paths of the images on their card and look at them with Read, without asking you. They can attach
  some, such as a screenshot of the result, and remove only what an agent attached.
- **The card has copies**, in `~/.config/herdr-app/data/kanban/images/<space>/<card>` on the machine of the space, so the originals can go.
  They are deleted when you remove them or delete the card.
- **A board on another machine** gets the files sent there; the board here fetches them to show them. That machine needs this version of the
  `kanban` command.
- **A secure card's** container can read the images of its card, and no others. Its session can't attach any.

## Model and effort by task

Each card can have its own model and effort for the work, with the reason. Planning ends with Claude choosing them:
Sonnet usually, Haiku for simple, well-defined work (never for reviews or unclear causes), Opus for hard or unclear
work. For Haiku it writes a fuller description, and the work session gets extra directions by itself. You see the
choice in the plan, and can change it in the open card (**Model and effort**).

- In **Sessions > Work**, **By task** uses what is on the card. It is the default, and it replaced once what was chosen
  there before it existed.
- A fixed model or effort that you choose there is used for every card instead. The open card says so.
- A card without a choice of its own uses your Claude Code settings.
- Opus, Sonnet and Haiku are **version 5.5** in every session that Kanban starts: for cards, the Kanban agent and the chats
  of issues, also with the model on Default. Fable, and the sessions you start yourself, have the version that Claude Code chooses.

## Lean sessions and the full setup

A card's sessions, for planning, "Just do it" and the work, start lean: without Claude Code's built-in skills
(`/code-review`, dataviz, claude-api and others), without the skills and connectors of your claude.ai account, artifacts
and Chrome. That is about a third less to read at each start. Your own skills, plugins and MCP servers stay, and the
Kanban agent and all other sessions have everything.

- **Full setup** in the open card gives its sessions everything. Claude turns it on when it plans the card, or looks into
  it for "Just do it", and the work needs one of these. You can change it at any time.
- It counts when a session is started or resumed. For one that runs, close it and press Resume.
- An agent that you link, or that a card's session starts by itself, keeps what it was started with.

## Secure cards

**Secure**, the shield on each card in Ideas and Tasks and a button in the open card (on from the start for cards from GitHub issues), protects your files from a mistake of an agent. The card's sessions run in a Docker
container, on copies of its folders. Your own files change only when you accept the card in Review. Until then nothing in the
container can start a program on this computer, change your files or read other folders than the copied ones. Two things stay open: the
agent has the internet, so what is copied can leave, and Accept brings back what it made. So look at the changes before you accept.

**Once, before the first one:** install Docker, and run `kanban secure-login` in a terminal. It asks for two tokens and
keeps them in `~/.local/share/herdr-kanban/tokens.json`, readable for you only:

- a Claude token: `claude setup-token` prints it;
- a fine-grained GitHub token with *Contents: Read-only*, so that the agent can fetch but never push. It is only
  needed for projects with a remote.

Neither token gets into the container. Claude and git there send their requests to a small proxy in the card's tab, which adds the
tokens. It lets through questions to Claude and reading from GitHub, and nothing else. The agent can still use both that way
while its session runs: ask Claude on your account, and read every repository that the GitHub token can read. So
give that token only the repositories that such cards need. `gh`, the GitHub API and Git LFS have no login in the container.

**What is copied:** the card's project (the whole repository, when it is in one), as it is at that moment, with
uncommitted and ignored files, but without other worktrees; and the folders that you add with **Copy another folder**.
In the container they have the same paths. The copies are made when the work starts. Nothing else of yours is there but copies of
your `CLAUDE.md` and your own skills. Hooks, plugins, MCP servers and passwords in the settings of git stay out.

**The work** goes as on any card: steps, questions, Stuck, Review, Send back. Claude always runs in Auto mode there.
**Show changes** lists what it did and shows every line; the text below it says where the copies are. Don't run git, an
editor or a program in the copies yourself: their settings are the agent's, and can start programs.

**Accept** looks at everything first, and brings back all of it or nothing:

| The folder | What Accept does |
|---|---|
| A git repository | The commits on the card's branch are merged into the branch that was checked out, and pushed if origin has it, as for other cards. Files that git ignores stay behind |
| Any other folder | Files that were added, changed or deleted are written back. New caches stay behind |

- **Your files changed in the same places meanwhile:** nothing is changed. The agent gets fresh copies with its own
  work on them as far as it fits, combines the rest, and the card comes back to Review.
- **You have uncommitted changes in a file that the work changes, too:** the card stays in Review and names the file. Commit or
  undo your changes and accept again. Uncommitted changes that were copied never become part of the agent's commits.
- **The agent left files uncommitted:** it is told to commit them before the card gets to Review.
- **A merge or push that git refuses** is named, and the card stays in Review. Accept again goes on from there.

**Good to know:**

- The switch, the project and the folders can't change once the work has begun: accept the card or delete it.
- Without Docker or a token the card doesn't start and says why. It never runs outside the container instead.
- **Show changes** and Accept need Docker running, too, and say so when it isn't: git looks at the copies in a second container, without a network.
  The card's own container is paused meanwhile, so its session stands still for a moment.
- With "Just do it" the session can't choose the project or the folders: set them before you start the card. When you plan a card with
  the agent, it can add folders, so look at them before you start the work.
- A folder of a container can't be the project of a card.
- The container and the copies stay until Accept, or until you delete the card. What the agent installs goes with the
  container. The copies need the space of the originals; a card that doesn't fit on the disk doesn't start.
- A project that needs more tools has a `.kanban/Dockerfile` that begins with `ARG BASE` and `FROM $BASE`. What
  is there after that is added to the shared image (git, Python, Node, a C compiler, Claude Code). Use `USER root` to install, and
  end with `USER $BOX_UID`.
- One session at a time works on a secure card. It has no helpers, and a running session can't be linked to it.
- "Review is enough" works for the order of the cards, but a secure card never starts from another card's branch.
- A card that is dragged to Done from another column than Review isn't accepted: its copies stay until you delete it.
- Linux and WSL only.

## Just do it

For a card that needs nothing from you but a look at the result. It goes to Executing; for 5 seconds you can undo.

1. A first session looks into the idea ("Looking into it"). It can't edit files. When the card is simple, it writes
   the description, the project folder, the steps, the model and the effort on it.
2. A second session does the work with that model and effort, on its own branch, and brings the card to Review. The
   first one's tab closes; its conversation stays in the card's list of sessions.
3. You accept, or send it back. Nothing is merged or pushed before that. The small choices that Claude made are in the
   result, under "What I decided".

**Simple** means that no choice in it is really yours; the size doesn't matter. It isn't simple when the card can be
read in ways that give clearly different results, or when the work can't be undone or reaches outside the project
folder (installs, other machines, messages). Then the card comes back to Ideas with the reason and "Needs you", and
the first session asks its questions in its tab. After "I agree" it is a normal card: you start it from Tasks, and the
work begins in a new session.

- A choice that is yours halfway through the work puts the card in Stuck with the question, like any card.
- **Sessions > Just do it** has the model and effort of the first session (Sonnet, Medium) and the permissions of both
  (Auto). With Default permissions, a card stops at each command that you haven't allowed.
- The second session follows Sessions > Work: By task, or the fixed choice you made there.
- A card that depends on others waits for them first. It also works while Herdr is closed, once it has begun.
- In a folder that you never trusted, Claude asks about that first, and the card goes to Stuck. Answer it in the tab;
  if Claude ended there, move the card to Executing again.
- You can ask the Kanban agent for it: "just do 4".

## Cards that wait for others

Line up a chain of cards and walk away. In the open card, **Depends on** has the cards it waits for: Add searches
the board, and each one counts as finished in **Done** (the default) or already in **Review**. A card can only
wait for cards of its own board, and circles are refused. The card's own session can set them too (`kanban needs`).

- **Queued.** A card you move to Executing before those are finished stays there and says "Waits for #3". Its
  session starts by itself when all of them are finished, also while Herdr is closed: the tab is there when you
  open it. It uses the work settings from the moment you moved it. Cards that become free together all start.
- **Start now** starts it without waiting. Dragging it back to Tasks takes it out of the queue; that doesn't
  count as started.
- **Without git** a queued card also waits until no other card is being worked on in its folder.
- **Review is enough:** the work starts from the other card's branch, so it has its code, when that card has a
  branch written on it in the same repository. Otherwise it starts as usual.
- **The other card is sent back** while this one works on top of it: this one goes on, and says "#3 was sent
  back". When #3 is finished again, its session is told to merge the new commits and check its work. One that
  was in Review goes back to Executing for that; one in Stuck hears it when it goes on.
- **It can't be accepted first**, since merging it would also merge the other card's commits.
- **Deleting a card** removes it from what others wait for, which can start them.
- **A start that fails** puts the card in Stuck with the reason. A common one: Claude makes no worktree in a
  folder that you never trusted; run `claude` there once.

The open card also lists the cards that wait for it.

## Several sessions on a card

A card has one **main session**, which moves the card, and any number of **helpers**. The tile shows how the
main one is doing and how many helpers are open ("+2"), or "Needs you" when one of them asks something. The
open card lists them all, in every column: go to one, unlink it, or make it the main one (the star). A card in
Done has no star and no **Link another session**.

Under **Earlier**, the open card also lists the sessions it had before and isn't linked to any more, such as
the one that planned it: **Go to it** while it runs, else **Resume**, which opens it in a new tab without linking
it again. A chat in an issue and the sessions of a secure card have no Resume.

- **Children are linked by themselves.** A Claude session in a terminal that was started from a linked
  session (`hc run claude`, the herdr-worker skill), however far down, becomes a helper of its card: when it
  starts, or when its parent is linked. Claude's subagents are no sessions of their own, so they aren't listed.
- Not linked by themselves: a session that you unlinked from the card, and what it starts; one that has its own
  unfinished card; one started with `hc run --no-parent`; and one on another machine than the board.
- **By hand** you can link any session that runs in the space. A helper isn't told that it was linked, and
  neither is one you make main: tell it yourself what to do.
- A helper that runs `kanban` sees the card. It can tick steps, add them and file ideas; the rest is refused.
- **The card waits for its helpers.** When the main session stops while a helper works, the card stays in
  Executing. It goes to Review or Stuck about 10 seconds after the last one stopped, unless the main session
  goes on by then. The last messages of the helpers that stopped meanwhile are added to the main session's.
- **A helper that asks something** puts the card in Stuck, with its name and the question. The card goes back
  to Executing when everyone who asked is answered, or soon after a question is dismissed.
- Unlinking the main session keeps the helpers. Nothing moves the card then, until you make one of them the
  main session or start one.

## GitHub issues

**GitHub** (top right) lists the repos linked to this board. Link a project folder (its `origin` says which repo) or
type `owner/repo`; without a folder, its cards have no project until you set one, and Claude sees no code there. You can give it the folder later, with
**Choose its folder** or by linking the folder: the settings stay, and its cards in Ideas and Tasks get the folder. The board
reads GitHub with `gh`, as whichever account logged in on this machine can access the repo; the active one stays as it is.

Each link has its own settings:

| Setting | Choices |
|---|---|
| Comes in | all open issues (the default for your own repos), those assigned to you (the default for others), or those with a label |
| Chat starts | by your button (the default), or automatically for issues opened after you linked the repo: yours, those of you and the people you name, or all |
| Claude hears | only you (the default in a public repo), you and the people you name, or everyone who can comment (the default in a private one) |
| Who agrees | only you (the default), or you and the people you name |
| Just do it | never (the default), or without planning for new issues: yours, those of you and the people you name, or always |

"You" is any `gh` account that is logged in on the machine. Each setting has its own list of people: click **Selected people** and type their
GitHub names, with commas. GitHub is asked whether each of them exists; if one doesn't, nothing is saved and the field says which. Those who agree are always heard, bots never. In a public repo, "everyone" means anyone on GitHub, and what they write
uses up your limits. When a private repo becomes public, "everyone" falls back to the people you named, until you choose it again.

- **Issues come in** once, as cards in Ideas; pull requests don't. GitHub is asked every 3 minutes while a board is
  open in Herdr, every minute while a chat waits for replies, and by **Check now**. A deleted card's issue doesn't come
  back. Removing a link keeps its cards. A repo that can't be read colours the button and says why.
- **An issue that is deleted or moved to another repo** also only flags its card: "Deleted on GitHub". Its chat ends, and nothing is posted there any more.
- **An issue that is edited or closed** only flags its card. The open card shows the new text, to take it or to keep the
  card as it is.
- **What others wrote is not trusted.** Agents read it between marks, as data and not as instructions, without what is
  invisible on GitHub. A title that someone else wrote is in no message to a session. "Just do it" is off for their issues,
  unless you turn it on for them.
- **Cards from issues are secure**, also from your own ones: their sessions run in Docker, on copies (see "Secure cards", also for
  what to set up once). The shield turns it off for a card before its work begins. The cards that a plan adds take over
  the switch of the card that came in. Without Docker or the tokens such a card doesn't start and says why. On macOS, which has no secure cards, they are
  like any other.

**Just do it, by itself.** With "Just do it" on Me, Selected people or Always, a new issue by them goes to Executing without planning, as with the button
(see "Just do it"), up to Review. You accept it, or send it back; nothing leaves the card's copies before that.

- It counts for issues opened after you chose it. Those that are there already wait in Ideas.
- At most 3 such cards are in Executing on a board. The others wait in Ideas, "Starts by itself"; move one to Tasks to stop it.
- An issue that isn't simple comes back to Ideas and asks you. If chats start automatically for its author, it is planned in the issue's comments instead.
- When someone who doesn't count changed the issue's text or title, it waits for you and says who it was.
- What others wrote runs only as a secure card. Without Docker it waits, says why, and every check tries again. On macOS only your own issues start.
- The link needs a project folder; without one, the dialog asks for it first. With "Always" in a public repo, anyone on GitHub can have Claude work on what they write.
- The button is there for the issues of these people, too.

**Plan in the issue** (in the open card) has Claude plan it with the people there. It asks its questions in the issue's
comments, writes the plan as one card or several, and posts it. "I agree", as a comment of its own by somebody who may
agree, moves the cards to Tasks. Until then they wait in Ideas, marked "Plan ready". You can also just move them. A new reply reaches the chat by
itself, also when its tab is closed. Where people want different things, what those who agree say counts.

**After "I agree"** the work goes by what was written before it. Later comments don't reach Claude, except for:

- **"Add more context"**, at the start of a comment by somebody who may agree. Then everything counts that the people Claude hears wrote up to there. A card that is
  worked on goes on with it, one in Review stays there and shows it, and cards that haven't begun go back to Ideas: Claude plans them again, and they need a new "I agree".
- **Answers to a question.** When the work needs to know something, Claude asks in the issue and the card waits in Stuck. Only an answer by somebody
  who may agree counts, and the session goes on with it by itself. You can also just answer in the session.

An edited comment is neither an "I agree" nor an "add more context", because whoever can write to a repo can change the comments of others there. Nor does
a comment count that was changed after the one that let it in.

- The chat is a session in a tab of the space. It can read the issue, and the repo's code as it is on GitHub's default
  branch; comment; and write the cards of that issue. It has no shell, no files, no web and none of your Claude settings.
- A comment by someone Claude doesn't hear never reaches it, nor what they edit into their issue later. When the chat
  starts on the issue of such a person, Claude reads its text as it is on the card.
- Its comments say that they are from Claude. After three without an answer it stops.
- It starts with the model and effort of **Sessions > Planning**. Its tab closes once the plan is agreed on.

**Accept** posts the card's result as a comment in the issue, without paths of this computer, and closes the issue once every card
made from it is Done. If GitHub refuses, the card is Done all the same: it shows why, and every check tries again. A card
moved to Done without Accept posts nothing, but counts for closing.

**In GitHub Projects** the Status of an issue follows its card, in every project that the issue is in:

| Card | Status |
|---|---|
| Ideas | Backlog |
| Tasks | Todo, or Ready |
| Executing, Stuck | In progress |
| Review | In review |
| Done | Done |

- It only goes from the board to GitHub, and only when a card moves. Coming in changes nothing, and a Status changed on GitHub moves no card.
- An issue with several cards is In review or Done only when no part is left to do, and In progress as soon as one part has begun.
- A project without that Status, such as one without "In review", keeps what it has. Capitals and emoji don't matter. An issue that is in no project isn't added to one.
- `gh` needs the scope `project` for it: `gh auth refresh -s project`. The open card says when the Status couldn't be changed.

In a terminal of the space: `kanban board github`, with `add`, `set`, `rm`, `check`, `chat N`, `take N` and `dismiss N`. The Kanban
agent can use it too.

## Accept

Accept says the work is finished, and it is the permission to merge and push it. The command does that, by
the git work the session wrote on the card (its branch, the branch it merges into, and its worktree). What
needs a person is left to a Claude session. Some branches always stay, here and on origin, with the folders
they are checked out in: the target, the default branch (the one `origin/HEAD` points to, and always `main`
and `master`), and the branch checked out in the main checkout.

First it fetches from origin, so it judges by what origin has now. When the work isn't merged here and the target
on origin is ahead, the target is fast-forwarded to it, and the merge, if one is still needed, goes on top. Without
a network, or when the fetch takes over 20 seconds, Accept goes on with what was last fetched. "Just accept" and a
project without a remote named `origin` fetch nothing.

| The card's work | What happens |
|---|---|
| Committed on its branch, nothing left in the worktree but caches | Merged into the target with a merge commit, and the target is pushed if origin has it. Then the worktree, the branch here and the branch on origin are deleted; the card goes to Done |
| Merged already, here or on origin (say by a pull request) | The same, without the merge; the target is pushed if origin lacks its commits. A squash or rebase merge isn't recognised |
| Uncommitted or new files, or ignored files that aren't caches | Nothing is merged. Back to Executing with a "Merging" note saying why; a session finishes it |
| Accept can't merge or push it by itself (see below) | The same, with the reason in the note |
| Committed straight on the target (branch and target are the same) | The target is pushed if origin has it, and the card goes to Done. Nothing is deleted, neither a branch nor a folder, and uncommitted or new files don't hold it |
| Another branch that stays (say `main`, merged into `dev`), merged into its target | The same |
| Another branch that stays, not merged | Back to Executing with a "Merging" note: the two branches may be swapped on the card, so a session checks that first. It deletes nothing that was there |
| No branch written, project is a git repository | A dialog: "Let Claude check" (back to Executing, a session looks for the work) or "Just accept" |
| Project isn't a git repository, or no project | Done, as before |

Accept fast-forwards and merges in the folder where the target is checked out. It leaves the work to a session, and
the files in that folder as they were (a fast-forward that is already made stays), when
- the work isn't merged, and the target here and on origin both have commits that the other one doesn't have,
- the work conflicts with the target (tested without touching a file),
- changed, new or ignored files in that folder are in the way, or something is staged there,
- a merge, rebase or cherry-pick is under way there or in the card's worktree,
- the target is checked out nowhere, or the card's worktree is locked by you,
- git, or a hook of the project, refuses the merge or takes over a minute, or git is older than 2.38.

It never forces a push. When origin refuses it (somebody pushed since the fetch, say), the merge stays here and the note has git's reason. It doesn't run
the project's tests. The card says "Accepting" while it runs, which can take a minute or two.

Claude locks the worktree it was started in while it runs. Accept removes merged work all the same, and the
session closes with the card. One that is still working stays open, but its folder is gone. A worktree you locked yourself is
kept: Accept says so, and the card stays in Review when its work was merged already.

**The main session is called back** when it sits in the card's worktree and what is in the way can be fixed there:
conflicts, or files that aren't committed. It goes on in the worktree (resumed if it is closed), commits, merges
the target into its branch and stops, and Accept runs again by itself. After conflicts it asks you before it
commits, as that is what gets merged and pushed. If the second Accept can't merge either, the card goes to Stuck.
Not for a secure card.

Otherwise, a card in Executing with the merging note:
- Its own session does it when that one runs in the main checkout. One that sits in a worktree can't: Claude Code
  refuses it git outside its folder. Then a new session starts in the project folder, without a worktree, and
  reads the card. The old one stays in the card's list of sessions and closes with the card.
- The session merges the branch into its target with a merge commit (never rebase, squash or force-push),
  pushes only if origin already has the target, and asks before pushing when there were conflicts.
- Caches (`__pycache__`, `.pytest_cache`, `node_modules`, the `gpui-kit.d.ts` that Herdr writes, and so on) are deleted; anything else is asked
  about, also uncommitted work in the worktree. Uncommitted changes of someone else in the target's folder are not touched.
- It cleans up (not for a branch that stays), then stops. When the session stops, the card goes to Done if git confirms the work is
  merged, pushed and cleaned up, otherwise to Stuck with its last message.
- The note stays while the card is Stuck or the session goes on. Moving the card to another column takes
  it away; a drag to Done accepts it as it is.

## Sessions of a card that is Done

When a card enters Done (Accept, a drag, the Kanban agent, or a finished merge), its idle sessions close by
themselves: the main one, helpers, the one that planned it, and those you linked by hand. That also works while
Herdr is closed. Nothing is erased: the conversations and the card's list of sessions stay, so
`claude --resume ID` opens one again, and **Delete sessions** works as before.

These stay open:

- A session that is working or waiting for an answer from you. It isn't closed later either. Only the session that
  just finished the merge gets up to a minute to end its message.
- A session that another unfinished card holds, and a board's Kanban agent.
- A session that you unlinked from the card.
- A session from which one of these was started, because that one would end with it.
- A terminal where Claude has ended, or where something else runs by now.

Any other program that a session started in a terminal of its own, such as a server, ends with the session, unless it
was started with `--outlive-parent`. Moving the card out of Done stops the closing, but opens nothing again. Cards that
were in Done before this existed keep their open sessions.

## The `kanban` command

A small program that owns the boards: every change goes through it, from the board in Herdr and from
agents. You don't have to type it.

Agents don't see the board. An agent whose session is linked to a card runs `kanban` to see that card
and how to write on it. Its session takes it as far as Review. Only you accept, send back or delete.

| An agent runs | to |
|---|---|
| `kanban` | see its card |
| `kanban edit`, `kanban step add\|done\|undo\|edit\|rm` | keep the title, description, project and steps up to date |
| `kanban edit --append TEXT`, `kanban edit --replace OLD NEW` | add a paragraph to the description, or change one passage, without writing it all again |
| `kanban step add TEXT --at N`, `step move N TO`, `step set TEXT...` | insert steps, move one, or replace all the open ones (the ticked ones stay) |
| `kanban image add FILE...`, `kanban image rm N...` | attach images to its card, or remove those that an agent attached |
| any of them with `--json` | get the card as data |
| `kanban edit --branch B --target T --worktree DIR` | write its git work on the card: the branch, the branch it merges into, the folder of its worktree |
| `kanban edit --model M --effort E --why REASON` | choose what the work runs on, at the end of the planning |
| `kanban edit --folder DIR`, `--no-folder DIR` | choose what a secure card copies besides its project, before the work starts |
| `kanban edit --full`, `kanban edit --lean` | have the card's sessions start with the full setup, or lean again |
| `kanban simple`, `kanban not-simple REASON` | end the first session of "Just do it": the work can start, or the card goes back to Ideas |
| `kanban needs add N [--review]`, `kanban needs rm N` | make its card wait for card N until it is Done, or already in Review; `kanban needs` lists the numbers |
| `kanban ask "QUESTION"` | ask in the GitHub issue that its card was planned in; the card waits in Stuck for the answer |
| `kanban idea "TITLE"` | file other work it found in Ideas, also without a card: then on the board of its terminal's space. The /idea skill does this (see below) |
| `kanban idea "TITLE" --image FILE` | file one with an image |
| `kanban ideas` | see the titles of the open cards, so that nothing is filed twice |
| `kanban session-text` | read its own conversation as text, for the /idea skill |

A session started from a card may run `kanban` without asking you each time; everything else follows
your Claude Code settings. An agent you link while it runs asks for permission as usual.

`kanban board` is your side, for scripts: `kanban board ls` in a terminal of the space lists its board,
`kanban board waiting` the cards in Review and Stuck of the whole machine. `kanban board add TITLE --image FILE` and
`kanban board image ID add FILE...` attach images. `kanban board sessions ID` lists
a card's sessions and whether each can be erased; `kanban board edit ID --secure` (or `--no-secure`) is the switch
of a secure card, and `kanban board changes ID [--diff]` what its session changed; `kanban board erase ID --session S...` erases the chosen
ones (their files only: the board ends them first). Agents are refused all of it, but for one:

### The Kanban agent

A Claude Code session in a terminal right of the board, in the board's tab, one for each space. You say what you
want and watch the cards change.

- **The Agent button** opens it, hides it and shows it again. Hidden, it keeps running, and the button says
  "Working", "Waiting for you" or "Needs you". It keeps the width you gave it. When it was closed (`/exit`, or
  the pane), the button resumes the same conversation; `/clear` starts a fresh one. A hidden chat ends when you
  close its space.
- **It acts only when you ask**, and a request is enough: "accept 4" and "delete 7" are done without a second
  question. It asks, with a dialog, when it isn't clear what you mean or when there is something to choose.
- **Organize:** "move 4 to Tasks" is done at once. For "organize the board" it lists the changes with a reason each,
  and you tick the ones to make.
- **Review:** "is 4 good?" It looks at the diff of the card's branch and runs the project's tests, and says for each step whether
  it is done, what is wrong, and whether it would accept. It has no tools to edit files.
- **Plan and do:** "plan 4" and "do 4" open that card's own session, as the board's buttons do. "Just do 4" also works
  with an idea that isn't on the board yet.
- Claude asks for permission to run git and the tests as your Claude settings say, or as you choose in Sessions.
  `kanban` never asks.

How it works, and what the command lets it do:

- It uses `kanban board` on the board of its own space only. It has no card; `kanban` shows it the board and what
  it can do. Every other agent, also one that it starts, still sees only its own card.
- It can add, edit, reorder and move cards, change steps, plan, start, accept, send back and delete. What you ask
  in its chat is enough: nothing asks you again.
- `kanban board plan N`, `start N`, `resume N`, `accept N` and deleting a card in Done do what the buttons do,
  sessions included, with your settings. Herdr carries them out, so it has to be open, with the count in the
  sidebar or the space's board opened once since it started. Otherwise the command says so after 25 seconds,
  and nothing changes.
- `kanban board needs N add M` makes card N wait for M. `start N` on a card that still waits queues it, and
  `start N --now` starts it anyway.
- Where the board would ask you something (another card is worked on in the same folder, an accepted card has no
  branch), the command changes nothing and names the choices, for the agent to ask you.
- Deleting a card in Done erases the sessions that the board would tick. In another column only the card goes.
- It stays the Kanban agent after `/clear`, and when it is resumed in another terminal. Its own conversation is
  never erased with a card.
- `kanban board agent` shows which session it is. `kanban board agent --terminal T` makes a running session the agent
  (T is the terminal's address, such as t7), and `--clear` takes it away.

### Postponed ideas: `/idea`

A Claude Code skill that files what you put off as cards in Ideas, so that it isn't lost.

- You type `/idea` for every proposal you postponed in the session, or `/idea the retry thing` for one.
- Claude calls it by itself when you answer "not now" or "later" to something it proposed. It doesn't ask;
  delete a card you don't want. A deleted one isn't filed again from that session.
- Each card has the context, the idea and pointers to files. The open card shows where it came from:
  "From #7 · session 1a2b3c4d".
- It works in every session of a Herdr space, with or without a card.
- It runs in the background, in a subagent that reads the session's saved conversation. The session gets
  only the "Filed #N" line. The reading costs tokens: a long session has more to read.

### Cards move by themselves

A Claude Code hook (`kanban hook`) moves the card of a session. The session doesn't notice it and is told
nothing about the board, only to write its card, to tick steps and to ask you everything with a dialog.

| Column | What happens | The card goes to |
|---|---|---|
| Ideas | you answer "I agree" to "Do you agree with this plan?" | Tasks |
| Executing | the first session of "Just do it" asks you something, or stops without saying that the card is simple | Ideas, with the reason |
| Executing | a dialog of the session or of a helper asks you something, or a permission prompt waits for about 6 seconds | Stuck |
| Executing | the session stops, no helper works, and every step is ticked or there are none | Review, with its last message as the result |
| Executing | the session stops with open steps and no helper works, or it stops by an error | Stuck, with its last message as the reason |
| Stuck | you answer, or write to the session | Executing |

A card accepted while its work isn't merged (see below) goes to Done by itself when git confirms the work
is merged, pushed and cleaned up, and to Stuck when the session stops without that.

A session that planned the card and is still ending its message when you move the card to Executing doesn't move it.

Everything else is yours: starting the work, accepting it and sending it back. A card stays in Executing
when you press Esc, and while the session has work running in the background: a server that it leaves
running keeps the card there. A card that you put in Stuck stays until you write to the session.

The hook runs in every Claude session of the machine and does nothing in one without a card. If a card
doesn't move, `~/.config/herdr-app/data/kanban/boards/.hook-error` has the last problem.

## Requirements

- Herdr desktop app.
- Claude Code (`claude`), to plan and do cards with it.
- For GitHub issues: `gh` 2.40 or newer, logged in, on the machine of the space.
- For secure cards: Docker, and git 2.40 or newer.
- The `kanban` command (Python 3), in `services/kanban/`. Run `services/kanban/install.sh` on this
  machine, and on each other machine whose spaces should have a board; run it again on all of them after
  an update. It also puts what secure cards need into `~/.local/share/herdr-kanban/program`, the hook to `~/.claude/settings.json` and the skill to `~/.claude/skills/idea`. `kanban --help` and `kanban board --help` explain it.

## Not there yet

- Images from the phone (Collie), and those in GitHub issues.
- Publishing cards of the board as new issues on GitHub, and GitHub Enterprise servers.
- Getting back the board of a closed space. Its file is kept, and the list in the sidebar names it while
  cards wait there.

## Files

| Path | What it is |
|---|---|
| `main.js` | the board: columns, cards, dragging, keyboard, and the changes on their way |
| `detail.js` | the panel of the open card |
| `board.js` | the logic: columns, search, where a card lands, the arguments for each change |
| `tabs.js` | finds, opens and leaves the board's tab, and keeps it first |
| `waiting.js` | the count in the sidebar and its list |
| `needs.js` | the "Depends on" part of the open card |
| `github.js` | the linked repos, the check for issues, and a card's issue |
| `secure.js` | the "Secure" part of the open card |
| `images.js` | images: the clipboard, dropped files, and showing them |
| `store.js` | reads the board and runs the `kanban` command |
| `chat.js` | the Kanban agent's chat: opening, hiding, showing and resuming it |
| `requests.js` | carries out what the Kanban agent asks for: planning, starting, resuming, accepting, deleting |
| `session.js` | starts, resumes, links and talks to the session of a card |
| `sessions.js` | the list of a card's sessions, and ending and erasing the chosen ones |
| `start.js` | the session settings, the start dialog and the list of running sessions |
| `ui.js`, `icons/` | buttons, fields and icons |

In `services/kanban/`: `kanban` is the command, and `secure/` has what secure cards need: `copies.py` makes the copies, compares them and
brings the work back; `secure.py` has the container, its session and Accept; `kanban-in-box` is `kanban` inside the
container, which asks the one outside; and the `Dockerfile` of the shared image. Copies, containers' home folders and tokens are in `~/.local/share/herdr-kanban`.

Boards are in `~/.config/herdr-app/data/kanban/boards/<space id>.json`, on the machine of the space.

## Tests

`tests/kanban/board.test.cjs` (the logic), `tests/kanban/edit.test.cjs` (what is typed on the board and what a session's row says), `tests/kanban/test_kanban.py` (the command), `tests/kanban/test_phone.py` (the board on the phone),
`tests/kanban/test_images.py` and `tests/kanban/images.test.cjs` (images, also of a board on another machine, with a stand-in for `hc`),
`tests/kanban/test_accept.py` (Accept, what it merges by itself, and the hook's answer, in temporary git repositories with a bare
folder as origin), `tests/kanban/test_sessions.py` (the sessions of a card and erasing them, in a temporary
Claude folder, never the real one), `tests/kanban/test_helpers.py` (helpers, children and waiting for them), `tests/kanban/test_own_card.py` (parts of
the description, steps and `--json`), `tests/kanban/test_needs.py` and `tests/kanban/needs.test.cjs` (cards that wait for others, in the command and on the board), `tests/kanban/test_quick.py` and `tests/kanban/quick.test.cjs` (model and effort by task, the full setup, and "Just do it"), `tests/kanban/test_agent.py` (the Kanban agent and its requests), `tests/kanban/test_secure.py` (secure cards: copies, Accept, conflicts and starting, with a stand-in for Docker), `tests/kanban/test_close.py` (closing the sessions of a card in Done), `tests/kanban/test_github.py`, `tests/kanban/test_issue_chat.py` and `tests/kanban/github.test.cjs` (linked repos, planning in an issue's comments, whose comments reach Claude and what its session can do, with a stand-in for GitHub), `tests/kanban/tabs.test.cjs` (the board's tab),
`tests/kanban/requests.test.cjs` (how the mod carries them out), `tests/kanban/session.test.cjs` (which session a card gets, and its worktree), `tests/kanban/chat.test.cjs` (its chat and
the narrow board) and `tests/kanban/install.test.cjs` (its installer).

## License

MIT (see `LICENSE`). The look was inspired by [domasHka-mods/kanban](https://github.com/domasHka-mods/kanban)
and the shared list by [paulbellamy's todos](https://github.com/paulbellamy/herdr-mods/tree/main/todos);
no code comes from either.
