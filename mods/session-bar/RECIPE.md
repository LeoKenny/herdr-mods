# session-bar: how it is put together

## Parts

- **`main.js`** has one `View`, `SessionBar`. `init` starts a timer that refreshes git every 8
  seconds (`refresh`), the 5-second countdown check (`tick`), and `watchInfo`: a folder watch each on
  the plugin's info folder and the router's (`readInfo`), a 3-second poll that reads only while a
  remote pane or the Kanban board is focused, and a 30-second look at Claude Code's plugin settings (`readPlugin`). A
  popup opened from a chip is the same class with `props().popup` set.
- **git:** `refresh()` runs `git status --porcelain=v1 -z -b` and the stash count, with
  `--no-optional-locks` so it never blocks another git. `parseStatus()` reads the result. The
  repo's folder is watched (`watchRepo`) so a change shows without waiting for the timer; only the
  shown repo's, the one before is cancelled.
- **Claude:** the plugin writes `~/.local/state/herdr-session-bar/<terminal>.json`; the bar reads
  the file of the focused pane's terminal. A model router (`cc-model-router`) writes its switch to
  `~/.local/state/herdr-model-router`.
- **Layout:** `frameRadius()` matches the bar's corners to the layout's pane frame, and
  `revealMod()` brings the block back if a layout hides it.

## Rules

- Git is run with the pane's folder and machine (`exec(..., { cwd, on })`), so a remote pane's
  git runs there.
- Only one git refresh runs at a time; a request during one is queued, not run in parallel.
- A pane on another machine (terminal `duat/t10k`) has its Claude info, router file and Claude
  Code settings read on that machine (`readTextFile(path, { on })`), under that machine's home
  (asked once of its shell, `homeOf`), by the bare id (`terminalOn`). Remote folders can't be
  watched, so they are polled every 3 seconds while the pane is focused.
- 5h / 7d: `withFreshLimits` replaces a file's limit meters with those of the newest info file
  on the same machine when that one is newer (`newestOf`, looked up at most every 20 seconds).
  ctx stays the session's own.
- The Kanban board (`isBoard`, a mod pane with `mod === "kanban"`) has no terminal. `readInfo`
  hands it to `readLimits`, which takes the limits of the space's machine from `newestOf`
  (`accountLimits`: the newest file's, or those of the newest with a reset time when it has only
  ctx). What the right side is about is `infoKey`, the terminal or `board:<machine>`, so a change
  of pane or machine drops the old numbers and a late read. The board is polled here as well as on
  a remote machine: a file written within 20 seconds of the last look is only seen by a later read.
  A machine that doesn't answer shows no limits, from the next lookup on.
- Reset times: a limit's `resetsAt` (ISO 8601) is optional in the file. The countdown is worked out
  while drawing (`timeLeft`, `resetClock`, `withResets`), never stored; `tick` looks every 5 seconds
  and redraws only when the text changed. `withKnownResets` fills a missing one from the newest file
  that has it, while that window is open.

## Dependencies

- The Claude plugin is `services/session-bar/claude-plugin`. `main.js` reads the file it writes;
  the plugin and the mod must agree on that file's fields.
- The "changed" chip opens filetree's tree (`mods/filetree`, which loads its icons from
  `mods/file-icons/icons`).

## Checks

```sh
node --test tests/session-bar
herdr-app check mods/session-bar
```
