# herdr-mods

My [Herdr](https://herdr.dev) mods, shared by every machine I run Herdr on.

## Layout

| Path | What it is |
|---|---|
| `mods/<name>/` | one mod: its code, `mod.json`, `README.md`, `RECIPE.md`, `LICENSE` |
| `services/<name>/` | a background service a mod needs, with its installer and tests |
| `upstream/` | an untouched copy of an upstream project, with `update.sh` to bring in a newer one |
| `tests/<name>/` | the tests of a mod (Node `node:test` or Python `unittest`) |
| `tests/smoke/` | checks every mod: `mod.json` is valid and every JavaScript file parses |
| `tests/support/` | the loader the Node tests use to run a mod's pure functions without Herdr |
| `sync-mods.sh` | copies `mods/` into Herdr's mods folder on this machine |
| `scripts/copy-herdr-notice.sh` | copies Herdr Desktop's LICENSE (hash-checked) and writes the notices of the mods that carry its code |

Each folder under `mods/` is one mod. Its folder is copied into `~/.config/herdr-app/mods/<name>`
on each machine by `sync-mods.sh`, so a mod's README, RECIPE and LICENSE travel with it. The
`services/`, `upstream/` and `tests/` folders are not copied to Herdr.

Herdr's own shipped mods are not here: Herdr replaces them on every start.

Left out of the repo: backup files (`*.bak*`), generated type files (`*.d.ts`), `node_modules/`,
and the per-machine herdr-nvim wrapper and app build.

## Mods

| Mod | What it does | License |
|---|---|---|
| `auto-title` | installs and manages Auto Title (a popup) | MIT |
| `better-sidebar` | sidebar with spaces, the agent manager and footer; a modified copy of Better Sidebar | Apache-2.0 |
| `claude-scheduler` | keeps Claude's usage windows open on a schedule, and resumes limit stops | MIT |
| `git` | changes, history and branches for the focused repository | MIT |
| `herdr-nvim` | a real nvim per tab, with a file tree beside it | Apache-2.0 (parts from Herdr Desktop) |
| `herdr-nvim-header` | the pane header for herdr-nvim's panes, with Preview and Source | Apache-2.0 (Herdr Desktop code) |
| `move-tab` | moves a tab and its terminals to another space | MIT |
| `nvim-links` | Ctrl-click a file path in a terminal to open it in herdr-nvim | MIT |
| `server-status` | CPU, RAM and GPU use of this computer and of servers over ssh | MIT |
| `session-bar` | a bottom bar for the folder, git and Claude Code status | MIT |

## Tests

Node tests (Node 20 or newer):

```sh
node --test $(find tests -name '*.test.cjs')
```

Python tests:

```sh
python3 -I -m unittest discover -s tests/better-sidebar
python3 -I -m unittest discover -s services/claude-scheduler/tests
```

Each mod is also checked by Herdr itself: `herdr-app check mods/<name>`.

## Gaps

These are dependencies a mod needs that are not in this repo yet:

- **`session-bar`** needs its Claude Code plugin (`session-bar/claude-plugin`), which lives only in
  the marketplace clone at `~/.claude/plugins/marketplaces/herdr-mods`. It also calls the filetree
  mod for its "changed" chip, which is not here either.
- **`move-tab`** needs `~/.local/bin/herdr-move-tab`, a Python script that lives only on each
  machine.
- **`herdr-nvim`** needs its install script (which builds the app and writes the per-machine
  wrapper), which is not in this repo.
- **`git`** is a build of a TypeScript project whose source is not in this repo; only the built
  `main.js` is here.
- **`auto-title`** installs a program from the kryptamine repository (MIT) and does not contain it.

Tests cover the pure logic of each mod. `git` and `herdr-nvim-header` are only checked for parsing
and `mod.json` (`tests/smoke`); their behaviour needs Herdr to run.

## Sync and machines

`sync-mods.sh` copies `mods/` into Herdr's mods folder on this machine, and it leaves the
per-machine herdr-nvim files alone. The mods are copied, not linked, because Herdr does not reload
a mod it reaches through a symlink.
