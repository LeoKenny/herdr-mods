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
| `pane-base.js` | Herdr's shipped pane header, copied as the app's install found it |
| `mod.json` | the title |

`.herdr-nvim` is written by herdr-nvim's install on each machine; it is not part of the mod.

## License

Apache-2.0 (see `LICENSE` and `NOTICE`): `pane-base.js` is Herdr Desktop's code.
