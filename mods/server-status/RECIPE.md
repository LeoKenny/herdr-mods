# Server Status: how it is put together

## Parts

- **`stats.js`** holds everything that doesn't need the app, so it runs under `node --test`:
  - `PROBE`, a shell script the server runs. It prints the hostname, the core count, `/proc/stat`
    twice half a second apart (CPU use is the change between the two), the memory totals, and one
    `gpu, ...` line per GPU. It has no single quote in it, so `quote()` can wrap it for ssh.
  - `sshArgs()` builds the ssh call: batch mode, a 5-second connect timeout, and a shared
    connection per host (`ControlPath`, kept 120 seconds) so each sample is not a new handshake.
  - `parse()` turns the output into a sample; `record()`, `runs()` and `thin()` keep the history
    and prepare it for the charts; `gpuTotals()` sums the GPUs; `readHosts()`, `addHost()` and
    `removeHost()` read and write the hosts file; `wait()` is the back-off.
- **`main.js`** is the `ServerStatus` view. It polls on a timer (`POLL`, `POLL_AWAY`), runs one
  probe per server at a time with a timeout (`TIMEOUT`), keeps 30 minutes of history (`KEEP`),
  and saves the history every 15 seconds (`SAVE`). The side widget and the dialog are two views of
  one mod, selected by `props().role`.

## Rules

- A server is probed through the hosts file on every sample, so an edit shows within one sample.
- Each view (the widget, the dialog) has its own copy of the module and takes its own samples. A view
  that opens gets the history so far from `history.json`, once.
- Nothing is written on a server.

## Changing it

- To read a new number, add it to `PROBE` and to `parse()`, and extend the test that feeds
  `parse()` a sample of that output.
- Keep `PROBE` free of single quotes, as its comment says. `quote()` would escape them, but the
  ssh command then becomes hard to read in a process list.

## Checks

```sh
node --test tests/server-status
herdr-app check mods/server-status
```
