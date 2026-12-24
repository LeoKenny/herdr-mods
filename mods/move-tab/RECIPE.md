# Move tab: how it is put together

## Parts

- **`main.js`** is one `View` class, `MoveTab`. `init` sets the filter and the input; `source()`
  finds the tab to move (the props' `target.id`, else the focused tab) and the space that holds
  it; `rows()` lists the spaces it can move to, then "New space"; `move()` runs the helper.
- The helper, `~/.local/bin/herdr-move-tab`, takes `TAB_ID (SPACE_ID | new) [--name=NAME]`. The
  mod passes the tab's name only when the tab was named by hand, so Herdr's automatic name stays
  automatic.
- The helper always runs on this computer. The app shows another machine's ids as
  `<machine>/<id>`: `herdr-app` and `hc` take them like that, while a terminal's labels hold the
  bare id.

## Rules that are easy to break

- Only spaces on the tab's own machine are offered, and "New space" makes one there: a running
  terminal can't change machine. `rows()` looks at each space's `machine`; the helper refuses too.
- Another machine answers more slowly: the helper waits 20 s for each step there (8 s here), and
  `move()` gives the whole run 120 s.
- Putting back after a failure parks again what already reached the destination, and waits (three
  steps' time) for a park that hasn't finished: a terminal relabelled too early loses its labels.
- The popup closes whether the move worked or not; a failure shows a toast with the helper's
  error text.

## Changing it

- The helper's path is written in `move()`: `${home()}/.local/bin/herdr-move-tab`.
- Keep `rows()` free of side effects; the tests call it directly.

## Checks

```sh
node --test tests/move-tab
python3 -I -m unittest discover -s tests/move-tab
herdr-app check mods/move-tab
```
