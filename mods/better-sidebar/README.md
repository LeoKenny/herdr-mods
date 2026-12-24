# Better Sidebar

A sidebar for Herdr desktop with three things in one place:

- **Spaces:** each space with its branch, its pull request status, its worktrees, its tabs and
  agents, and the Claude Code sessions in it that aren't running (interrupted, closed). Sessions
  without a space and those on claude.ai are in an Offline group below. Each space's tabs and
  sessions fold away from a chevron on its row. A sub-agent gets its parent's Close and Delete
  actions.
- **Agents (the agent manager):** the running agents, grouped or by priority, and the Claude Code
  sessions that aren't running, with resume, hide, delete and kill.
- **Footer** and a panel toggle.

A session you hide (the x on its row) moves to a folded **Hidden** group, last in Offline, in both
tabs. **Show** there puts it back where it was. A hidden session that runs again is no longer hidden.

Sessions keep their Herdr space: a `SessionStart` / `SessionEnd` hook writes a record per session,
so a session cut off by a crash, a reboot or a closed window can be listed and resumed in its
terminal.

This is a modified copy of [Better Sidebar](https://github.com/munza/herdr-mods/tree/main/better-sidebar)
by Tawsif Aqib (Apache-2.0). The changes are listed in `NOTICE`.

## Requirements

- Herdr desktop app 0.1.16 or newer, and Python 3 on every machine whose sessions you want listed.
- Git; the GitHub CLI (`gh`) for pull request status. Without `gh`, set
  `"pull_request_status": false` in the mod's settings.

## Install

```sh
./services/better-sidebar/install.sh
```

Run it from the repo root on each machine where Claude Code runs. It:

1. copies the mod to `~/.config/herdr-app/mods/better-sidebar` (keeping the `settings` block of an
   installed `mod.json`, and leaving out the `jsconfig` and generated type files);
2. sets the `SessionStart` and `SessionEnd` hooks in `~/.claude/settings.json` to
   `offline.py track start|end`, replacing any earlier `offline.py track` hook (for example the old
   idle-agent-manager mod's), with a backup at `settings.json.bak-better-sidebar`.

`--mod-only` copies the mod and skips the hooks.

The mod keeps Better Sidebar's name, so it replaces an installed Better Sidebar.

### Layout

Herdr's shipped layouts are restored on every start, so use a layout you own
(`herdr-app do layout.clone '{"name":"main","as":"mine"}'` makes one). In the sidebar, put the
lists block where the spaces and agents blocks were, and the footer at the bottom:

```json
{ "id": "lists", "type": "block", "content": { "mod": "better-sidebar", "props": { "view": "lists" } } },
{ "id": "sidebar-footer", "type": "block", "size": { "px": 37 }, "content": { "mod": "better-sidebar", "props": { "view": "footer" } } }
```

The other blocks (`spaces`, `agents`, `panel-toggle`) still work. The agent manager on its own is
`{ "view": "idle" }`.

### Coming from the idle-agent-manager mod

This replaces it. Hidden sessions, folded groups and state times were copied from its store the
first time the lists block opened, and the install moves its hooks. The records it wrote are the
same files and keep working.

## Automatic restore

A cut-off session is resumed by itself (`claude --resume`) in its terminal once that terminal is
back. To stop that, set `auto_restore` to `false` in the installed `mod.json`:

```json
{
  "$schema": "./mod.schema.json",
  "version": "3.11.0",
  "place": "none",
  "title": "Better Sidebar",
  "settings": { "auto_restore": false }
}
```

Cut-off sessions then stay under Interrupted, and a click resumes one in a new tab. The setting
belongs to the Herdr app that has it and covers every machine that app reads; another computer's
Herdr connected to the same machine follows its own setting.

`install.sh` keeps `settings`, but `sync-mods.sh` overwrites the installed `mod.json`, which turns
restore on again. To keep the setting through a sync, set it in the repo's
`mods/better-sidebar/mod.json`.

## Files

| Path | What it is |
|---|---|
| `mods/better-sidebar/` | the mod |
| `mods/better-sidebar/views/idle.js` | the agent manager |
| `mods/better-sidebar/offline.py` | lists sessions, writes the records, deletes and restores them |
| `mods/better-sidebar/claude_ai.py` | lists claude.ai sessions |
| `services/better-sidebar/install.sh` | copies the mod and sets the hooks |
| `tests/better-sidebar/` | the tests (Node and Python) |
| `upstream/` | the untouched upstream copy at `upstream/COMMIT`, with its LICENSE and NOTICE |
| `upstream/update.sh` | brings in a newer upstream (see RECIPE) |

## Tests

```sh
node --test tests/better-sidebar
python3 -I -m unittest discover -s tests/better-sidebar
```

## License

Apache-2.0 (see `LICENSE` and `NOTICE`).
