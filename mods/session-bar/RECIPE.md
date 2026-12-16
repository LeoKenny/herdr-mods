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

## Gaps

- The Claude plugin should live in this repo (`session-bar/claude-plugin`), as `main.js` already
  says. Until it does, a fresh machine has no source for it here.

## Checks

```sh
node --test tests/session-bar
herdr-app check mods/session-bar
```
