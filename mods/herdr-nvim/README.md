# herdr-nvim

A real Neovim for each Herdr tab, with a native file tree beside it. The tree and the tab's nvim
open and close together. Clicking a file in the tree opens it in that tab's nvim; markdown, images
and SVG files can be previewed in nvim's place.

## What it does

- **File tree** in the side panel's Files slot (the tab bar's Files button, or cmd-e). New, rename,
  copy and delete through a dialog; a key list with `?`.
- **nvim pane** of the tab, opened and closed with the panel by a controller (`sync.js`).
- **Preview** of a markdown, image or SVG file in the tab's nvim's place, and back to the source.
- **Picker** for cmd-o, and a card that offers to install Neovim when it is missing.
- **Remote spaces:** a space on another machine runs its nvim there, with that machine's
  herdr-nvim.

## Requirements

- Herdr desktop app.
- Neovim 0.10 or newer on each machine that runs nvim tabs. `services/herdr-nvim/app/bin/install-nvim.sh`
  installs it (Homebrew, or Neovim's release into the user's data folder); the card in the mod offers
  to run it.
- herdr-nvim's app and wrapper, built and written per machine by its install command, which is not
  in this repo yet. The app's Lua source is in `services/herdr-nvim/app/` (`lua/`, `plugin/`).
  `sync-mods.sh` never copies the wrapper or the build.

## Files

| Path | What it is |
|---|---|
| `main.js` | the one mod, in five roles: panel, sync controller, preview, dialogs, card |
| `tree.js`, `tree-model.js`, `tree-view.js`, `tree-keys.js`, `tree-parts.js` | the file tree: listing, model, view, keys |
| `sync.js`, `sync-rule.js` | the controller that opens and closes the nvim pane with the panel; the rule is a pure function |
| `ops.js`, `lib.js` | file operations and the calls to the herdr-nvim binary |
| `panel.js`, `preview.js`, `pick.js`, `dialog.js`, `card.js`, `keys-help.js` | the other roles |
| `mod.json` | the panel's place and focus |

## Tests

`tests/herdr-nvim/pure.test.cjs` checks the sync rule (what happens on first look, a tab switch,
Files opened or closed, nvim closed) and the machine-prefix helpers.

## License

Apache-2.0 (see `LICENSE` and `NOTICE`): parts of the tree follow Herdr Desktop's shipped files
mod.
