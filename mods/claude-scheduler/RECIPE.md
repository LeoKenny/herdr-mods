# claude-scheduler: how it is put together

See [`services/claude-scheduler/RECIPE.md`](../../services/claude-scheduler/RECIPE.md). This folder
holds the parts Herdr copies: `main.js` (the popup), `mod.json`, and `claude_scheduler.py` (the
service and its command line). The installer and tests are kept in `services/claude-scheduler/`
because they are not part of the mod.
