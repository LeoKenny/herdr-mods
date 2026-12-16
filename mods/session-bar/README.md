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
- The **session-bar Claude Code plugin** (`session-bar/claude-plugin`) installed in Claude Code.
  The plugin is **not in this repo yet**: its source is in the marketplace clone at
  `~/.claude/plugins/marketplaces/herdr-mods/session-bar/claude-plugin`.
- The filetree mod, for the "changed" chip's view. It is not in this repo either (see the root
  README).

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
