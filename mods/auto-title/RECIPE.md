# Auto Title: how it is put together

## Parts

- **`main.js`** draws the popup with `gpui-kit`. It holds no logic of its own: each button calls
  a function in `service.js`.
- **`service.js`** does everything on the machine. It finds the installed copy (per OS, in the
  user's data folder), asks it `desktop status` (JSON with `version`, `running`, and optionally
  `latest`), and starts installs and `desktop install`. It never guesses: a copy that can't
  answer is an error, not "not installed".
- **`install.sh`** runs in a new terminal tab (`terminal.open`), so it finishes even if the popup
  closes. It writes its result to `status` in a folder under the app home, which the popup polls
  (`status()` in `service.js`). Its first line of output is the code; a non-zero code is a
  failure with the reason on the next line.

## Versions

- `VERSION` in `service.js` is the release this mod installs. Its comment marks it for
  release-please, which keeps it equal to `herdr-plugin.toml` in the kryptamine repository (a Go
  test there holds the two together). This repo has no release-please config, so set `VERSION` by
  hand to a release that exists.
- `newest()` installs a newer release if the installed copy reports one in `latest`.
- Only plain `X.Y.Z` release numbers are used in a download URL (`RELEASE`).

## Changing it

- A renamed mod must change `MOD` in `service.js` (it points at the mod's scripts) and the
  `install.sh` path it runs.
- Adding an OS means a new entry in `COPIES` (where the installed copy lives) and a new branch in
  `install.sh` for its asset name.

## Checks

```sh
node --test tests/auto-title
herdr-app check mods/auto-title
```
