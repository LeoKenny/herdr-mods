# herdr-nvim header

The pane header for herdr-nvim's panes. It is Herdr's own pane header with one extra button:

- on herdr-nvim's nvim pane, while the file is markdown, an image or an SVG: **Preview**, which
  shows the file rendered in nvim's place;
- on the preview pane: **Source**, which puts nvim back as it was (for an image or SVG the button
  reads "nvim", since there is no source to show).

Every other pane keeps Herdr's header unchanged.

## Requirements

- [herdr-nvim](../herdr-nvim) on the machine.

## Files

| Path | What it is |
|---|---|
| `main.js` | the header: the button and when it shows |
| `pane-base.js` | Herdr's shipped pane header, as upstream's copy has it |
| `mod.json` | the title |

herdr-nvim's install puts the header of the Herdr on that machine in place of `pane-base.js`, and
`sync-mods.sh` leaves that one alone. Install again after a Herdr update that changes its header.
`.herdr-nvim` marks the folder as herdr-nvim's own; the install writes it on each machine, and the
sync skips it.

## License

MIT, from upstream (see `LICENSE`). `pane-base.js` is Herdr Desktop's code, Apache-2.0 (see
`LICENSE-herdr-desktop` and `NOTICE`).
