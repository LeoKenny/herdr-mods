# Move tab: how it is put together

## Parts

- **`main.js`** is one `View` class, `MoveTab`. `init` sets the filter and the input; `source()`
  finds the tab to move (the props' `target.id`, else the focused tab) and the space that holds
  it; `rows()` lists the spaces it can move to, then "New space"; `move()` runs the helper.
- The helper, `~/.local/bin/herdr-move-tab`, takes `TAB_ID (SPACE_ID | new) [--name=NAME]`. The
  mod passes the tab's name only when the tab was named by hand, so Herdr's automatic name stays
  automatic.

## Rules that are easy to break

- A space on another machine is never offered, and a tab on one gets no rows at all: the helper
  works on this computer only. `rows()` looks at each space's `machine`.
- The popup closes whether the move worked or not; a failure shows a toast with the helper's
  error text.

## Changing it

- The helper's path is written in `move()`: `${home()}/.local/bin/herdr-move-tab`.
- Keep `rows()` free of side effects; the tests call it directly.

## Checks

```sh
node --test tests/move-tab
herdr-app check mods/move-tab
```
