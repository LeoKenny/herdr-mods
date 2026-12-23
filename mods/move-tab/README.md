# Move tab

Moves a Herdr tab, with its running terminals, to another space on this computer, or to a
new space. Tabs on other machines can't be moved. Open the mod on the focused tab. On this machine it is bound to `ctrl-shift-m` in
`keys.json` (the binding is local config, not part of the repo). Type to filter, use ↑/↓ and Enter to pick, Esc to leave.

Terminals keep running: each one is parked and relabelled into the target space, so Herdr adopts
it there as a new tab. Splits and mod panes of the tab are not carried over. If a move fails
halfway, the terminals go to a new tab in the space they came from.

## Requirements

- Herdr desktop app.
- `herdr-move-tab`, a Python script in `services/move-tab/`. Run `services/move-tab/install.sh` on
  the computer Herdr's window runs on, to put it in `~/.local/bin`, where the mod runs it.

## Files

| Path | What it is |
|---|---|
| `main.js` | the popup: the source tab, the list of spaces, the filter |
| `mod.json` | popup size and place |

## Tests

`tests/move-tab/rows.test.cjs` checks which spaces are offered: never the tab's own space, only
spaces on the same machine, "New space" last, the filter, and a target passed in the props.

## License

MIT (see `LICENSE`).
