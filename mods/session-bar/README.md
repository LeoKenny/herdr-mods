# session-bar

A bottom bar of chips for any Herdr layout.

- **Left:** the focused pane's folder, its git branch, and git chips: ↑ to push, ↓ to pull,
  changed, staged, conflicts, stashes. Chips act: "changed" opens filetree's Changed view, ↑ and ↓
  open a push or pull menu.
- **Right, while the focused pane runs Claude Code (or Pi):** the model, the effort, the context
  window, and the ctx / 5h / 7d meters. The numbers come from the session-bar Claude Code plugin,
  which writes one file per terminal under `~/.local/state/herdr-session-bar/`. Clicking a Claude
  chip opens a card with every number.

Colours come from the theme.

## Requirements

- Herdr desktop app, git.
- The session-bar Claude Code plugin, in `services/session-bar/claude-plugin`. Install it in Claude
  Code as a local plugin from that folder.
- The filetree mod (`mods/filetree`, with `mods/file-icons`), for the "changed" chip's view. Both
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

## License

MIT (see `LICENSE`).
