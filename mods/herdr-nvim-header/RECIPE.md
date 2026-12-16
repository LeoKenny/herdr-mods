# herdr-nvim header: how it is put together

- `pane-base.js` is a copy of Herdr's shipped pane mod. A mod can't import another mod's files, so
  the copy is made by herdr-nvim's install from the app's own `mods/pane/main.js`. Re-copy it when
  Herdr changes its header, then check the button still lands where it did.
- `main.js` decides, from what the tab's nvim reports (the `watch` file that herdr-nvim's app
  writes, read and watched for changes), whether the header shows Preview, Source, or Herdr's
  header unchanged.
- The header of a pane that is not herdr-nvim's is the shipped one, untouched.

## Checks

```sh
herdr-app check mods/herdr-nvim-header
```

There are no pure functions to test here; the smoke test checks that the files parse (see
`tests/smoke`).
