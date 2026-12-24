# Better Sidebar: how it is put together

## Layers

1. **Upstream** (`upstream/better-sidebar/`): the untouched copy of munza's Better Sidebar at the
   commit in `upstream/COMMIT`. Nothing here is edited.
2. **The mod** (`mods/better-sidebar/`): our copy, with our changes on top. Every file in it that
   came from upstream is a three-way merge of the two.
3. **The installer** (`services/better-sidebar/install.sh`): copies the mod into the app and sets
   the Claude Code hooks. Nothing else in this mod writes `~/.claude/settings.json`.

## Views

`main.js` picks a part from `props().view`: `lists`, `agents`, `footer`, `panel-toggle`, `idle` and
`idle-sort`. A missing or unknown view is the `spaces` part.

- `views/lists.js` is the combined sidebar, Spaces and Agents tabs (`combined` in settings). Its
  Agents tab is `views/idle.js`; its Spaces rows come from `views/spaces.js`.
- `views/spaces.js` draws each space with its branch, pull request, worktrees, tabs and agents, and
  the sessions of the space that aren't running.
- `views/agents.js` is the `agents` part; it also exports `namePrefix`, which the other views use.
- `views/idle.js` is the agent manager (`Idle`, and `IdleSort` for the priority order).
- `views/ui.js` holds the shared widgets; `views/find-node.js` finds a node in the layout.
- `settings.js` merges the user's `settings` block (in the installed `mod.json`) over the defaults in
  `defaults.js`. Herdr reloads the mod when that file is saved.
- `git/checkouts.js` and `git/pr-status.js` read worktrees and pull request status (`gh`).

## Sessions

Claude Code runs `offline.py track start|end` on `SessionStart` and `SessionEnd`. Each run writes a
record in `~/.local/state/claude-restore/sessions/`, and `SessionEnd` moves it to `closed/` beside
it instead of deleting it, so the space a session ran in is kept. A Claude that another one started
in the same terminal (`claude -p` in a tool call) writes none: the terminal stays the outer
session's. `offline.py list`, `delete`, `kill`, `close`, `forget` and `restore` do the rest.

`restore` brings cut-off sessions back in their terminals, one run at a time on a machine, and never
one that is running. The mod runs `refresh` (`restore`, then `list`) on every machine every 30 s and
when an agent starts or stops, so a record whose terminal isn't back yet is tried again each time.
With the `auto_restore` setting off it runs `list` instead, from its first read on, and nothing is
restored by itself.
`claude_ai.py` lists claude.ai sessions.

## Upstream updates

`upstream/update.sh [commit]` clones munza's repo, and for each file of the upstream mod and tests
it does one of: take upstream's version, keep ours, or merge the two with `git merge-file` against
the old snapshot. Conflicts are left marked and listed; the snapshot and `upstream/COMMIT` are
updated either way. Then:

```sh
node --test tests/better-sidebar
python3 -I -m unittest discover -s tests/better-sidebar
herdr-app check mods/better-sidebar
```

Upstream's tests (`agents`, `lists`, `spaces`) sit at `tests/better-sidebar/` here, and the script
maps them there. Run `upstream/update.sh` only when you want the newer upstream in; it changes
files in the repo.

## Changes from upstream

Listed in `NOTICE`. The ones that matter when merging: the session records in `offline.py` and
`views/idle.js`, and the sub-agent Close and Delete in `views/agents.js`.

## Checks

```sh
herdr-app check mods/better-sidebar
```
