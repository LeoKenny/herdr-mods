# nvim links

Ctrl-click (Cmd-click on macOS) a file path in a terminal to open it in the tab's
[herdr-nvim](../herdr-nvim), at the line and column the path names:

- `src/app.ts:42`, `src/app.ts:42:7`, `src/app.ts(42,7)`, `src/app.ts#L42`

A column needs a line; `#L42` and ranges such as `:5-12` have none.

When the path Herdr found doesn't exist, the text of the link is tried: first without its line
and column, then whole, as a file name.

Anything it can't open in nvim goes on to the next link handler, and then to Herdr's own
opener: folders, missing files, and binaries and archives.

In a terminal on another machine the path is a file there, and it opens in that tab's nvim on that
machine. That machine's Herdr window can be closed. `~/` and `file:` links work there too.

## Requirements

- herdr-nvim installed on this machine (its wrapper is `mods/herdr-nvim/bin/herdr-nvim` under
  the app home; the mod calls it to open the file). For links in a terminal on another machine,
  herdr-nvim on that machine too.

## Files

| Path | What it is |
|---|---|
| `link.js` | the handler: reads the line and column, finds the file, opens it |
| `mod.json` | registers `link.js` as a handler for file links |

## Tests

`tests/nvim-links/link.test.cjs` checks the line and column forms, relative paths, the fallbacks, the cases that pass on, links on another machine,
and what happens when nvim fails.

## License

MIT (see `LICENSE`).
