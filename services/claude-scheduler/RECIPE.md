# claude-scheduler: how it is put together

## Parts

- **`mods/claude-scheduler/claude_scheduler.py`** is both the service and the command line the popup
  uses. `run` is the service loop (a systemd user unit, `claude-scheduler.service`); `status`,
  `config get|set` and `kicker on|off` are what the popup calls through herdr-core on each machine.
  It uses only the Python standard library.
- **`mods/claude-scheduler/main.js`** is the popup: one tab per machine, and Save for each.
- **`services/claude-scheduler/install.sh`** copies the mod into the app and installs the service on
  this machine (`--mod-only` skips the service, which the popup can install on other machines).

## Rules that matter

- Usage windows belong to the account, not to a machine, so saving the kicker on one machine turns
  it off on the others.
- The next kick is timed from the real end of the window, which each kick reports, so a window
  opened by hand is never cut short.
- Resume skips a session whose input box holds unsent text, and says so, because sending would
  glue the message onto that text.

## Tests

`tests/test_claude_scheduler.py` (Python, standard library) imports the service from
`mods/claude-scheduler/`:

```sh
python3 -I -m unittest discover -s services/claude-scheduler/tests
```

## Changing it

- The service and the popup must agree on the `config` JSON. Change `config set`'s schema and
  `main.js` together, and add a test for the new field.
- The mod's files are copied by `install.sh`, so a new file in `mods/claude-scheduler/` must also be
  named there if the installer lists files; today it copies three.
