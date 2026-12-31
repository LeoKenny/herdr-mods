# Server Status

CPU, RAM and GPU use of this computer and of servers you reach over ssh, in two views:

- **the sidebar widget:** a row of meters per server;
- **the dialog** it opens (palette: "Server Status"): the last half hour of each as charts.

Samples are taken every 5 seconds while the window is in front, and every 30 seconds while it is
in the background. A server that stops answering is retried with a longer wait each time, up to
a minute.

## Requirements

- Herdr desktop app.
- For each server: ssh access with keys (the mod never asks for a password, `BatchMode=yes`), and
  `sh`, `/proc` and `/proc/meminfo` on it (any Linux). GPUs are read with `nvidia-smi` when it is
  there, including WSL's copy.

## Servers

The list is `data/server-status/hosts.json` in the app home, read on every sample:

```json
["local", "dgx01", "duat"]
```

`"local"` is this computer. `"dgx01 via hypnos"` reaches `dgx01` through `hypnos`, using the
gateway's own ssh keys and names. The same can be written as `{ "host": "dgx01", "via": "hypnos" }`.
A file that is missing or unreadable means `["local"]`. While the file is not valid JSON, the
dialog refuses to change it, so a typo never costs you the other servers.

The dialog's Servers panel edits the list, and sets for each server whether going online or offline
notifies you and whether its metrics are hidden. A server that has been silent for some minutes (2
unless you set another number there) is left out until it answers again.

## Files

| Path | What it is |
|---|---|
| `main.js` | the widget and the dialog, the polling, the history it keeps |
| `stats.js` | the probe the servers run, how its output reads, the history and the hosts file (pure) |
| `mod.json` | the dialog's size and the palette command |

The app home keeps its state under `data/server-status/`: `hosts.json`, `history.json` (the last
30 minutes), `timing.json` and `notify.json`.

## Tests

`tests/server-status/stats.test.cjs` checks the probe's output (CPU from two readings, memory,
GPUs), the sizes, the wait, the hosts file, the ssh calls for direct and gateway servers, and the
history.

## License

MIT (see `LICENSE`).
