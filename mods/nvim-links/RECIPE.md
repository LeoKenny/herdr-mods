# nvim links: how it is put together

## Parts

- `mod.json` declares `link_handlers` with `kind: "file"`. Herdr calls `handleLink({ link,
  source })` for each link clicked. The handler returns `"handled"` or `"pass"`; a pass goes to the
  next handler.
- `link.js` reads the line and column from the link, or from its raw text (`place()`), lists the
  files the link may mean (`candidates()`), and opens the first that exists (`find()`).

## Rules

- Only a local terminal in a tab is taken (`source.tab` set, no `source.machine`).
- Binary and document extensions (`BINARY`) pass without a check, so nothing is opened that nvim
  would show as noise. A binary `link.path` passes at once.
- The files tried, in order: `link.path`; the text without its place; the whole text as a file
  name, without line and column. A relative one is resolved against the terminal's folder.
- The file must exist (`test -f`) before nvim is called: folders pass.
- The column is `link.column`, else the one in the text when its line is the line used. There is
  no column without a line.
- The target is `path[:line[:column]]`, passed to `herdr-nvim open --tab <tab> [--space <space>]`.
  A name that itself ends in a number always gets both numbers.

## Changing it

- To add a line form, add a regex next to `ANCHOR`, `RANGE` or `PLACE` and a test for it.
- To add a binary extension, extend `BINARY`.

## Checks

```sh
node --test tests/nvim-links
```
