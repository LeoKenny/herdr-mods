# session-bar: how it is put together

## Parts

- **`main.js`** has one `View`, `SessionBar`. In `init` it runs two loops: a timer that refreshes
  git every 8 seconds (`refresh`), and a folder watch on the plugin's info folder (`watchInfo`,
  `readInfo`). A popup opened from a chip is the same class with `props().popup` set.
- **git:** `refresh()` runs `git status --porcelain=v1 -z -b` and the stash count, with
  `--no-optional-locks` so it never blocks another git. `parseStatus()` reads the result. The
  repo's folder is watched (`watchRepo`) so a change shows without waiting for the timer.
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
- Reset times: a limit's `resetsAt` (ISO 8601) is optional in the file. The countdown is worked out
  while drawing (`timeLeft`, `resetClock`, `withResets`), never stored; `tick` looks every 5 seconds
  and redraws only when the text changed. `withKnownResets` fills a missing one from the newest file
  that has it, while that window is open.

## Dependencies

- The Claude plugin is `services/session-bar/claude-plugin`. `main.js` reads the file it writes;
  the plugin and the mod must agree on that file's fields.
- The "changed" chip opens filetree's Changed view (`mods/filetree`, which loads its icons from
  `mods/file-icons/icons`).

## Checks

```sh
node --test tests/session-bar
herdr-app check mods/session-bar
```
