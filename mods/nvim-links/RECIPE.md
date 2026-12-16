# nvim links: how it is put together

## Parts

- `mod.json` declares `link_handlers` with `kind: "file"`. Herdr calls `handleLink({ link,
  source })` for each link clicked. The handler returns `"handled"` or `"pass"`; a pass goes to the
  next handler.
- `link.js` reads the place from the link, or from its raw text (`place()`), then resolves a
  relative path against the terminal's folder.

## Rules

- Only a local terminal in a tab is taken (`source.tab` set, no `source.machine`).
- Binary and document extensions (`BINARY`) pass without a check, so nothing is opened that nvim
  would show as noise.
- The file must exist (`test -f`) before nvim is called: folders pass.
- The line is passed as `path:line` to `herdr-nvim open --tab <tab> [--space <space>]`.

## Changing it

- To add a line form, add a regex next to `ANCHOR`, `RANGE` or `PLACE` and a test for it.
- To add a binary extension, extend `BINARY`.

## Checks

```sh
node --test tests/nvim-links
```
