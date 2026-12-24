# Move tab

Moves a Herdr tab, with its running terminals, to another space on the same machine, or to a
new space there. That goes for tabs on other machines too; a tab can't move from one machine to
another, because a running terminal can't change machine. Open the mod on the focused tab. On this
machine it is bound to `ctrl-shift-m` in `keys.json` (the binding is local config, not part of the
repo). Type to filter, use ↑/↓ and Enter to pick, Esc to leave.

Terminals keep running: each one is parked and relabelled into the target space, so Herdr adopts
it there as a new tab. Splits and mod panes of the tab are not carried over. If a move fails
halfway, the terminals that had left their tab go to a new tab in the space they came from,
including those already in the destination.

## Requirements

- Herdr desktop app.
- `herdr-move-tab`, a Python script in `services/move-tab/`. Run `services/move-tab/install.sh` on
  the computer Herdr's window runs on, to put it in `~/.local/bin`, where the mod runs it. It
  reaches other machines from there through `herdr-app` and `hc`, so nothing is installed on them.

## Files

| Path | What it is |
|---|---|
| `main.js` | the popup: the source tab, the list of spaces, the filter |
| `mod.json` | popup size and place |

## Tests

`tests/move-tab/rows.test.cjs` checks which spaces are offered: never the tab's own space, only
spaces on the same machine, "New space" last, the filter, and a target passed in the props.
`tests/move-tab/test_herdr_move_tab.py` runs the helper against a fake `herdr-app` and `hc`: moves
on this computer and on another one, a move that fails, and the refusal to change machine.

## License

MIT (see `LICENSE`).
