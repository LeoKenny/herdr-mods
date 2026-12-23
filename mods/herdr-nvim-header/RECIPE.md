# herdr-nvim header: how it is put together

- `pane-base.js` is a copy of Herdr's shipped pane mod. A mod can't import another mod's files, so
  herdr-nvim's install copies the app's own `mods/pane/main.js` here on each machine, and
  `sync-mods.sh` leaves that copy alone. The one in this repo is upstream's (a test compares them), for
  a machine without one. After a Herdr update that changes its header, run the install again and
  check the button still lands where it did.
- `main.js` decides, from what the tab's nvim reports (the `watch` file that herdr-nvim's app
  writes, read and watched for changes), whether the header shows Preview, Source, or Herdr's
  header unchanged.
- A tab on another machine (its ids carry a `machine/` prefix) is asked on that machine:
  `runBin` runs herdr-nvim there, the context goes bare, and the `watch` file is read there and
  polled every `REMOTE_POLL_MS` (its folder can't be watched from here).
- The header of a pane that is not herdr-nvim's is the shipped one, untouched.

`main.js` is upstream's file plus one section of `services/herdr-nvim/local-changes.patch`. Make
the change in `mods/herdr-nvim-header/main.js`, then regenerate that section from the upstream copy
so the patch and the file agree.

## Checks

```sh
herdr-app check mods/herdr-nvim-header
node --test tests/herdr-nvim-header
```

The tests load `main.js` with the app's functions stubbed: the context for local and remote tabs,
the binary's machine, and what the follow loop reads and watches for each.
