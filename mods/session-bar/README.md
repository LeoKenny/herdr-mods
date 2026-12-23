# session-bar

A bottom bar of chips for any Herdr layout.

- **Left:** the focused pane's folder, its git branch, and git chips: ↑ to push, ↓ to pull,
  changed, staged, conflicts, stashes. Chips act: "changed" opens filetree's tree, which marks what
  changed; ↑ and ↓ open a push or pull menu.
- **Right, while the focused pane runs Claude Code (or Pi):** the model, the effort, the context
  window, and the ctx / 5h / 7d meters. The numbers come from the session-bar Claude Code plugin,
  which writes one file per terminal under `~/.local/state/herdr-session-bar/`. Pi's come from a Pi
  extension that writes the same file and is not in this repo
  (`~/.pi/agent/extensions/herdr-session-bar.ts`). Clicking a Claude chip opens a card with every
  number.
  5h also shows the time left until it resets ("5h 67% · 1h 42m"), and the card says when 5h and
  7d reset. Once that time has passed, a limit shows 0% (and 5h "reset") until the next reading.
  A session whose file has no reset time (a plugin older than 0.3.0, Pi) uses the one another
  session on that machine wrote; with none there, only the percentage shows.
  For a pane on another machine, the file is read on that machine, so the plugin has to be
  installed there too. The 5h and 7d limits belong to the account, so when another session on
  the same machine wrote its file later, the bar shows that file's 5h and 7d (an idle session's
  own are as old as its last turn).

Colours come from the theme.

## Requirements

- Herdr desktop app, git.
- The session-bar Claude Code plugin, in `services/session-bar/claude-plugin`. Install it with
  `claude plugin marketplace add LeoKenny/herdr-mods` and
  `claude plugin install session-bar@herdr-mods`.
- The filetree mod (`mods/filetree`, with `mods/file-icons`), for the "changed" chip. Both
  are installed by `sync-mods.sh`.

## Files

| Path | What it is |
|---|---|
| `main.js` | the bar: git refresh, Claude info, the chips and their cards |
| `mod.json` | the mod's place (no overlay: it sits in the layout) |

## Tests

`tests/session-bar/pure.test.cjs` checks the helpers: model names, the window label, folder
names, the git status parser (branch, upstream, ahead/behind, each kind of change), and Claude
pane detection.
`tests/session-bar/remote.test.cjs` checks remote panes: files read on the pane's machine by bare
id, the remote home asked once, no redraw for an unchanged file, the router switch from that
machine's settings, local panes unchanged, and the newest file's 5h / 7d standing in for an
idle session's. `tests/session-bar/plugin.test.cjs` also runs the plugin's terminal probe against
a made-up `/proc`: background sessions write for their attach clients' terminals.
`tests/session-bar/reset.test.cjs` checks the reset times: the countdown, the card's clock times,
a window that has ended, files without reset times, and the meters the plugin writes.

## License

MIT (see `LICENSE`).
