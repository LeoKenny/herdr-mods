# herdr-mods

My [Herdr](https://herdr.dev) mods, shared by every machine I run Herdr on.

## Layout

| Path | What it is |
|---|---|
| `mods/<name>/` | one mod: its code, `mod.json`, `README.md`, `RECIPE.md`, `LICENSE` |
| `services/<name>/` | a background service or a helper a mod needs, with its installer and tests (also `session-bar`'s Claude plugin, `move-tab`'s script, `kanban`'s command) |
| `services/herdr-nvim/upstream/`, `services/git/upstream/` | the whole upstream project each of those mods comes from, untouched, with the local changes as `local-changes.patch` beside them; `services/herdr-nvim/install.sh` installs the first with the patch applied, the git mod's source is the second |
| `upstream/` | an untouched copy of an upstream project, with `update.sh` to bring in a newer one |
| `.claude-plugin/marketplace.json` | lets Claude Code install `session-bar`'s plugin from this repo |
| `tests/<name>/` | the tests of a mod (Node `node:test` or Python `unittest`) |
| `tests/sync-mods/` | checks what `sync-mods.sh` copies, deletes and leaves alone, and which removed mods it lists |
| `tests/smoke/` | checks every mod: `mod.json` is valid and every JavaScript file parses |
| `tests/support/` | the loader the Node tests use to run a mod's pure functions without Herdr, and the sandbox the installer tests run in |
| `bench/` | measures on tasks of this repo whether a Claude Code plugin saves tokens, with the result for ponytail |
| `sync-mods.sh` | copies `mods/` into Herdr's mods folder on this machine |
| `scripts/copy-herdr-notice.sh` | copies Herdr Desktop's LICENSE (hash-checked) and writes the notices of the mods that carry its code |

Each folder under `mods/` is one mod. Its folder is copied into `~/.config/herdr-app/mods/<name>`
on each machine by `sync-mods.sh`, so a mod's README, RECIPE and LICENSE travel with it. The
`services/`, `upstream/` and `tests/` folders are not copied to Herdr.

Herdr's own shipped mods are not here: Herdr replaces them on every start.

Left out of the repo: backup files (`*.bak*`), generated type files (`*.d.ts`), `node_modules/`,
`target/` (herdr-nvim's build output), and the per-machine herdr-nvim wrapper.

## Mods

| Mod | What it does | License |
|---|---|---|
| `auto-title` | installs and manages Auto Title (a popup) | MIT |
| `better-sidebar` | sidebar with spaces, the agent manager and footer; a modified copy of Better Sidebar | Apache-2.0 |
| `claude-scheduler` | keeps Claude's usage windows open on a schedule, and resumes limit stops | MIT |
| `git` | changes, history and branches for the focused repository | MIT |
| `herdr-nvim` | a real nvim per tab, with a file tree beside it | MIT (parts from Herdr Desktop, Apache-2.0) |
| `herdr-nvim-header` | the pane header for herdr-nvim's panes, with Preview and Source | MIT (Herdr Desktop code, Apache-2.0) |
| `kanban` | a task board per space, shared with the agents working there, GitHub issues as cards, and a count of what waits for you in the sidebar | MIT |
| `move-tab` | moves a tab and its terminals to another space | MIT |
| `nvim-links` | Ctrl-click a file path in a terminal to open it in herdr-nvim | MIT |
| `file-icons` | a lazy file browser with Material Icon Theme icons; the icon store for filetree | Apache-2.0 (based on Herdr's files mod) |
| `filetree` | the file tree with git status, used by session-bar's "changed" chip | MIT (based on claude-code-filetree) |
| `server-status` | CPU, RAM and GPU use of this computer and of servers over ssh | MIT |
| `session-bar` | a bottom bar for the folder, git and Claude Code status | MIT |

## Tests

Node tests (Node 20 or newer):

```sh
node --test $(find tests -name '*.test.cjs')
```

Installers are tested in a sandbox (`tests/support/sandbox.cjs`): the home directory and PATH are
temporary, and `systemctl`, `brew`, `curl`, `herdr-nvim` and the Herdr CLI are fakes. Nothing
reaches the real home, the Herdr app or the systemd user manager.

Tests that need something this machine may not have skip themselves:

- `tests/filetree/build-icons.test.cjs` checks the icon table against material-icon-theme 5.40.0
  when `ICON_PACKAGE` is set to its `dist/material-icons.json`
  (`npm pack material-icon-theme@5.40.0`, then extract it).
- `tests/herdr-nvim/app-install.test.cjs` needs the release build of herdr-nvim
  (`cargo build --release` in `services/herdr-nvim/upstream`).
- `tests/herdr-nvim/fs.test.cjs` needs `nvim`.
- `tests/git/vendor.test.cjs` runs bun's checks when bun and the dependencies are installed
  (`bun install` in `services/git/upstream`).

Python tests:

```sh
python3 -I -m unittest discover -s tests/better-sidebar
python3 -I -m unittest discover -s tests/move-tab
python3 -I -m unittest discover -s tests/kanban
python3 -I -m unittest discover -s services/claude-scheduler/tests
```

Each mod is also checked by Herdr itself: `herdr-app check mods/<name>`.

## Gaps

What is still not verified or not done:

- **herdr-nvim's full install** (`herdr-app/install.sh` with a real layout) runs only in upstream's
  end-to-end suite, on macOS with the Herdr app. Here it is tested up to the refusals (the Herdr app
  not open, no layout, an unknown option).
- **Installers on a real machine.** Each installer is tested in a sandbox. Only `kanban`'s has been run
  for real, on winkenny (WSL; linux-kenny on Tailscale) and duat.
- **`kanban` with the real Claude.** Planning and working on a card were tried with it outside Herdr. In a separate
  test Herdr it ran a chain of cards that wait for each other, also with Herdr closed, and the Kanban agent with a
  card that the agent started and accepted. There, too: "Just do it" with simple cards, an ambiguous one and one that
  reaches outside the project, and the work starting with the model and effort of its card. A board of another machine was tried with a stand-in for Claude only,
  and the Kanban agent's chat not at all there.
- **`kanban` with the real GitHub** was tried once from start to end on a private repo with two accounts. Not tried: a public
  repo with strangers (only tested with a stand-in), a card from an issue in its container (secure is its default), questions of the work and
  "add more context" in an issue, changing the Status in a real GitHub Project (only read), "Just do it" that starts by
  itself for a new issue, and a board of another machine.
  A secure card was tried with the real Claude and Docker on a git project and a plain folder: work, Review, a conflict,
  combining, Accept and clean-up. Ways out of its container before Accept (settings of git, links in the home, a folder swapped while it
  is read) were tried with the real Docker on a throwaway home, without Claude. An image of a project's own was built and run, without a session. Not tried: a secure card on another machine.
- **`upstream/update.sh`** is tested against a local stand-in for upstream, not GitHub.
- **Licences.** `filetree`, `file-icons` and the session-bar Claude plugin come from cybertron288's
  MIT repository (kept as MIT, with file-icons under Apache-2.0 because its marketplace notice says
  it is based on Herdr's code). Confirmed for file-icons.
- **`idle-agent-manager`** was deleted locally without checking its remote (GitHub returns 404), and
  no copy survives. Its logic lives on in better-sidebar. Accepted: nothing is rebuilt.
- **`auto-title`'s program** is downloaded from kryptamine's release by its installer and is not in
  this repo, by design.

## Sync and machines

`sync-mods.sh` copies `mods/` into Herdr's mods folder on this machine, and it leaves the
per-machine herdr-nvim files alone. The mods are copied, not linked, because Herdr does not reload
a mod it reaches through a symlink.

The `settings` of an installed `mod.json` belong to the machine and are kept: a non-empty block
replaces the repo's one whole (no merge by key), and everything else in `mod.json` comes from the
repo. So settings that once came from the repo stay installed too: changing or removing them in the
repo later doesn't reach that machine. Edit the installed file for that. Keeping them needs
`python3`; without it, that mod's `mod.json` is left as it is and the sync says so.

A mod that is removed or renamed in the repo stays installed and goes on running. After the sync,
`sync-mods.sh` lists the folders of those mods (`--watch` again only when the list changes) and never
deletes them: delete the ones you don't want. A folder in `mods/` without `mod.json` is not synced. It finds them in the repo's git history, so Herdr's own
mods and mods from elsewhere are not listed. Without git there is no list, and in a shallow clone it
can be incomplete.
