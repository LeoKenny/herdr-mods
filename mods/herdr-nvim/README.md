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

Limits of remote spaces: opening nvim or a preview pane there goes through that machine's own Herdr
app, so it has to be open; the tree key inside a remote nvim acts on that machine's window; `o` (open
in the system's app) is for this computer's files; and a preview reads at most 1 MiB of Markdown or
5.5 MiB of an image.

## Requirements

- Herdr desktop app.
- Neovim 0.10 or newer on each machine that runs nvim tabs. `services/herdr-nvim/app/bin/install-nvim.sh`
  installs it (Homebrew, or Neovim's release into the user's data folder); the card in the mod offers
  to run it.
- herdr-nvim's app and wrapper, built and written per machine by its install command,
  `services/herdr-nvim/upstream/herdr-app/install.sh` (it needs cargo, or a prebuilt `--binary`, and
  the Herdr app open). `services/herdr-nvim/app/` is a copy of the app's Lua, plugin and Neovim
  installer; the install takes them from `upstream/`. `sync-mods.sh` never copies the wrapper or the
  build.

**The order matters: install first, then `sync-mods.sh`.** The install writes upstream's own mods,
without our changes for remote spaces, so sync again after every reinstall. On a machine that was
synced first, it stops, because the folders aren't ones it wrote: move `herdr-nvim` and
`herdr-nvim-header` out of Herdr's mods folder, install, then sync.

## Files

| Path | What it is |
|---|---|
| `main.js` | the one mod, in five roles: panel, sync controller, preview, dialogs, card |
| `tree.js`, `tree-model.js`, `tree-view.js`, `tree-keys.js`, `tree-parts.js` | the file tree: listing, model, view, keys |
| `sync.js`, `sync-rule.js` | the controller that opens and closes the nvim pane with the panel; the rule is a pure function |
| `ops.js`, `lib.js` | file operations and the calls to the herdr-nvim binary |
| `preview.js`, `pick.js`, `dialog.js`, `card.js`, `keys-help.js` | the other roles |
| `panel.js` | reads, shows and hides the side panel |
| `mod.json` | the title, focus, and no place of its own |

## Tests

`tests/herdr-nvim/pure.test.cjs` checks the sync rule (what happens on first look, a tab switch,
Files opened or closed, nvim closed) and the machine-prefix helpers. `remote.test.cjs` checks that the
mod is upstream's plus `services/herdr-nvim/local-changes.patch`, and what remote spaces do.
`app.test.cjs`, `app-install.test.cjs` and `install-nvim.test.cjs` check the app part and its
installers.

## License

MIT, from upstream (see `LICENSE`). Parts of the tree follow Herdr Desktop's shipped files mod, which
is Apache-2.0 (see `LICENSE-herdr-desktop` and `NOTICE`).
