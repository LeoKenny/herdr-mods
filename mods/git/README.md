# Git

Changes, history and branches for the repository of the focused pane, in one overlay window:

- **Changes:** the files that changed, a tree or flat list, staging and unstaging, and each diff
  inline or split, with reusable diff tabs.
- **History and graph:** the commits, their lanes, and the line history of a file.
- **Branches, remotes and rebase:** create, switch, merge, reset, rebase, push and pull, with a
  confirmation for anything that rewrites history.
- **Workspaces** and a command catalog (the same actions from a dialog).

Unlike upstream's, it never fetches by itself: the timed refresh reads only this computer, and Fetch
and Pull reach the remote.

## Requirements

- Herdr desktop app, git.

## Files

| Path | What it is |
|---|---|
| `main.js` | the whole mod: a compiled build of its TypeScript project (version 0.4.0, per its header) |
| `mod.json` | the window overlay (focusable) |

## Tests

`tests/smoke` checks that `main.js` parses, and `tests/git/vendor.test.cjs` that it is upstream's
build plus our patch. The bundle is not tested function by function here (upstream has its own tests).

## License

MIT (see `LICENSE`).
