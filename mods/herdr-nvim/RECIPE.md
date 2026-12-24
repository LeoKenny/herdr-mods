# herdr-nvim: how it is put together

## One mod, five roles

`main.js` is one `View`. `init` reads `props()` and picks a part: `Preview` (props `preview`),
`PickBar` (`bar`), `KeyHelp` (`help`), `Dialog` (`dialog`), `Card` (`card`), or, with `overlay`
set, a one-shot that toggles the panel and closes. With `role: "sync"` it is the controller
(`Sync`); otherwise the file tree (`Tree`). Only the props decide: `mod.json` gives the mod
no place of its own.

## The controller

`sync.js` looks at the shown tab every change: which tab, whether Files is open, whether the tab's
nvim is open. `sync-rule.js` turns the two looks into one decision: show or hide the panel, open or
close the tab's nvim, and whether the tree key hid the panel (kept, so nvim stays). The rule is a
pure function on purpose, so its cases are tested without the app.

## The helper

Everything that touches nvim goes through `lib.js`: `nvim(command, args, tab)` runs
`<appHome>/mods/herdr-nvim/bin/herdr-nvim <command> ... --ctx <json>`. Exit code 3 means nvim is
missing, and the card is opened. A remote tab runs the helper on its own machine (`runBin` with
`on`), with bare ids, and the ids it answers with get the machine prefix back (`qualifyOut`).

## Gotchas

- The tree and the preview are separate blocks: a close must end their loops (`close()`).
- A mod's file can't import another mod's file. `herdr-nvim-header` therefore copies the pane
  base it needs.
- The app part (`app/`) and the wrapper (`bin/`) are per machine. `sync-mods.sh` never copies
  them.

## Changing it

- The mod is upstream's (`services/herdr-nvim/upstream/herdr-app/mods/`) plus
  `services/herdr-nvim/local-changes.patch`. After a change here, write the patch again (paths
  `a/herdr-app/mods/…`, so it applies at upstream's root); `tests/herdr-nvim/remote.test.cjs` fails
  until the two agree. `upstream/` itself is never edited.
- The Lua is patched too: `services/herdr-nvim/app/lua` is upstream's `lua/` plus the same patch
  (paths `a/lua/…`), and the same test compares them. A machine gets it from
  `services/herdr-nvim/install.sh`, which applies the patch to a temporary copy of `upstream/`, not
  from `app/`.
- Add a role in `main.js`'s `init` and in the header comment that lists the roles.
- Keep the rule in `sync-rule.js` pure; add a row to `tests/herdr-nvim/pure.test.cjs` for each new
  case.

## Checks

```sh
node --test tests/herdr-nvim
herdr-app check mods/herdr-nvim
```
