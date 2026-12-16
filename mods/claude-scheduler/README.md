# claude-scheduler

A Herdr popup for Claude Code's usage windows: a kicker that opens each 5-hour window on a weekly
schedule, and resume of sessions that stopped at a usage limit. The work is done by
`claude_scheduler.py`, run as a systemd user service on each machine.

The full documentation (install, behaviour, settings) is in
[`services/claude-scheduler/README.md`](../../services/claude-scheduler/README.md); the parts and how
they fit are in [`services/claude-scheduler/RECIPE.md`](../../services/claude-scheduler/RECIPE.md).
The installer and the tests are in `services/claude-scheduler/`.
