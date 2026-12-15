# herdr-mods

My Herdr mods, shared by every machine I run Herdr on.

Each folder under mods/ is one mod. Both machines link their ~/.config/herdr-app/mods/<name> to this checkout,
so editing a mod here (or pulling) updates it everywhere.

- Herdr's own shipped mods are not here: Herdr replaces them on every start.
- Backup files (*.bak*), generated type files (*.d.ts) and the herdr-nvim app build are left out.
- session-bar comes from duat (it includes the Pi support); the other mods were identical on both machines.

`services/` holds the background services a mod needs, with their installers and tests. sync-mods.sh only copies `mods/`, so nothing in `services/` reaches Herdr's mods folder. Currently: `services/claude-scheduler`.
