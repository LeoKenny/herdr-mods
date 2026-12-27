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
  herdr-nvim. This window makes the nvim and preview panes itself (`remote.js`), so that machine's
  Herdr window can be closed.

Limits of remote spaces: what is asked from inside a remote nvim or the picker still goes to that
machine's own window. So the tree key in a remote nvim acts there, an image picked with cmd-o needs
that window open, and after a pick the keyboard goes back to the pane it was in. cmd-o opens the
tab's nvim before the picker shows, and it stays open if you press Esc. `o` (open in the system's
app) is for this computer's files; and a preview reads at most 1 MiB of Markdown or 5.5 MiB of an
image.

What the tree refreshes, and when:

- A folder changes when something in it does. Herdr refuses to watch a folder with more than 4096
  folders in it (those git ignores don't count); the tree then looks again every 5 s, and a preview
  every 2 s.
- Git marks follow the files, and `git add` and commits, also in a worktree and in a subfolder of a
  repo.
- A link to a folder opens like a folder. What is behind it is listed every 3 s while it is open.
  Files there get no git marks, and the tree doesn't move to nvim's file there: nvim gives the real
  path. `.` on such a folder makes the real folder the root, and there both work. Deleting or
  renaming the link leaves the folder it points to alone.
- A file whose name itself ends in a number after a colon (`log-12:30`) always opens at line 1.

## Requirements

- Herdr desktop app.
- Neovim 0.10 or newer on each machine that runs nvim tabs. `services/herdr-nvim/app/bin/install-nvim.sh`
  installs it (Homebrew, or Neovim's release into the user's data folder); the card in the mod offers
  to run it.
- herdr-nvim's app and wrapper, built and written per machine by its install command,
  `services/herdr-nvim/install.sh` (it needs cargo, or a prebuilt `--binary`, and the Herdr app
  open). It installs `upstream/` with `services/herdr-nvim/local-changes.patch` applied: the patch
  goes into a temporary copy, and the copy's `herdr-app/install.sh` runs with the same arguments.
  `upstream/herdr-app/install.sh` run by itself installs without the patch, and then a file name
  with `$NAME` in it can make the tree change or delete another file. `sync-mods.sh` never copies
  the wrapper or the build.
- `services/herdr-nvim/app/` is a copy of the app's Lua, plugin and Neovim installer, the Lua with
  the patch applied. The install doesn't read it.

**The order matters: install first, then `sync-mods.sh`.** The install writes the mods without this
repo's added files (README, licences), so sync again after every reinstall. On a machine that was
synced first, it stops, because the folders aren't ones it wrote: move `herdr-nvim` and
`herdr-nvim-header` out of Herdr's mods folder, install, then sync. A tab's nvim that is already
running keeps the old Lua until its pair is opened again (with unsaved work, until it is closed).

## Files

| Path | What it is |
|---|---|
| `main.js` | the one mod, in five roles: panel, sync controller, preview, dialogs, card |
| `tree.js`, `tree-model.js`, `tree-view.js`, `tree-keys.js`, `tree-parts.js` | the file tree: listing, model, view, keys |
| `sync.js`, `sync-rule.js` | the controller that opens and closes the nvim pane with the panel; the rule is a pure function |
| `ops.js`, `lib.js` | file operations and the calls to the herdr-nvim binary |
| `remote.js` | the nvim and preview panes of a tab on another machine, made by this window |
| `preview.js`, `pick.js`, `dialog.js`, `card.js`, `keys-help.js` | the other roles |
| `panel.js` | reads, shows and hides the side panel |
| `mod.json` | the title, focus, and no place of its own |

## Tests

`tests/herdr-nvim/pure.test.cjs` checks the sync rule (what happens on first look, a tab switch,
Files opened or closed, nvim closed) and the machine-prefix helpers. `remote.test.cjs` checks that the
mod and `app/lua` are upstream's plus `services/herdr-nvim/local-changes.patch`, and what remote
spaces do, with the other machine's window closed. `tree.test.cjs` runs the tree with stand-ins for the app, on real folders and git repos:
refused watches, git marks, a folder the tab gets later, linked folders, names that end in a number.
`fs.test.cjs` runs the tree's file operations in headless nvim on file names with `$NAME` and on links.
`local-install.test.cjs` checks `services/herdr-nvim/install.sh`. `app.test.cjs`,
`app-install.test.cjs` and `install-nvim.test.cjs` check the app part and upstream's installers.

## License

MIT, from upstream (see `LICENSE`). Parts of the tree follow Herdr Desktop's shipped files mod, which
is Apache-2.0 (see `LICENSE-herdr-desktop` and `NOTICE`).
