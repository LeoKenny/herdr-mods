# Auto Title

A popup for [Herdr](https://herdr.dev) desktop that installs, starts and updates **Auto Title**
on this computer, and says whether it runs at login.

Auto Title itself names Herdr's tabs and panes from the git branch, the running process, and
Claude Code, Codex and other agent sessions. It is the `herdr-auto-title` program from
[kryptamine/herdr-auto-title](https://github.com/kryptamine/herdr-auto-title) (MIT). This mod
does not contain that program: it downloads the release that matches `VERSION` in `service.js`
and runs its installer.

## Requirements

- Herdr desktop app.
- macOS, Linux or Windows. On Windows the installer runs in Git Bash, or in PowerShell via
  `install.cmd` / `install.ps1` on machines without Git Bash.
- Access to GitHub releases.

## Use

The popup opens from its mod (`auto-title`). It shows the installed version, whether the service
runs, and the buttons to install, start or update. Installing opens a terminal tab on this
computer that runs `install.sh`, then the popup follows its status file until it is done.

## Files

| Path | What it is |
|---|---|
| `main.js` | the popup |
| `service.js` | asks the installed copy what it is, starts the install, compares versions |
| `install.sh` | downloads the release for this OS and CPU, and installs it |
| `install.cmd`, `install.ps1` | Windows: `install.cmd` runs `install.sh` in Git Bash, or without it `install.ps1`, the same in PowerShell |
| `mod.json` | popup size and place |

## Tests

`tests/auto-title/service.test.cjs` checks the version comparison, the choice of release to
install, and how the installed copy's status is read. Run with the other Node tests (see the
root README).

## License

MIT (see `LICENSE`). The program this mod installs is MIT, by its own authors.
