"""The tasks: what each session is asked, and the hidden tests that judge it. All start from BASE.

Each is a change this repo really got later, so the hidden tests come from the real one. The prompts name
every behaviour the hidden tests check, so that a run fails for its work and not for a guess."""

BASE = "af72824"  # 2026-12-24

TASKS = {
    "fix": {
        "prompt": """In mods/server-status: when hosts.json has a typo and isn't valid JSON, Add or Remove in the \
dialog saves a new list over it, and the other servers are lost. Fix it: addHost and removeHost must throw an \
Error that says the file isn't valid JSON, so that nothing is saved. A missing or blank file still counts as \
only "local". Don't commit.""",
        "hidden": "fix.test.cjs",
        "reference": ("d2dc1d3", ["mods/server-status/stats.js"]),
    },
    "feature": {
        "prompt": """sync-mods.sh overwrites the installed mod.json of each mod, so settings changed on this \
machine are lost. Make it keep them:
- If the installed mod.json has a non-empty "settings" object, that object replaces the repo's one whole (no \
merge by key), and everything else in mod.json comes from the repo. The installed file keeps its permissions, \
and no temporary file is left behind.
- When that changes the file, print a line that names the mod and mod.json, also with --dry-run, which writes \
nothing. If the installed file already holds the same data in another layout, leave it alone and print nothing.
- If there is nothing to keep (no settings, empty settings, or an installed file that isn't valid JSON), it is \
a plain copy as today.
- If the repo's mod.json isn't valid JSON, leave the installed one as it is and say so on stderr, naming the mod. \
The sync goes on and still ends with status 0.
- Use python3 for the JSON. Without python3, leave the mod.json of a mod with settings as it is, sync the rest \
of that mod, and say on stderr that python3 is missing and for which mods; with --watch say it once, not every round.
Add tests, and update the docs that this makes wrong. Don't commit.""",
        "hidden": "feature.test.cjs",
        "reference": ("ffbed7d", ["sync-mods.sh"]),
    },
    "cleanup": {
        "prompt": """Clean up mods/better-sidebar without changing what it does:
- views/idle.js has its own copies of helpers that views/agents.js also has (narrow, toggleSidebar, clean, title, \
RANK, kidStatus, SECTION, SECTION_STATUS, duration, icon). Keep one copy of each. Where two copies differ, the one \
in agents.js is right.
- offline.py works out where hc is in three places. Do it once.
- Nobody uses the probe command of claude_ai.py. Remove it and what only it needs.
Also remove what these changes leave unused. Don't commit.""",
        "hidden": "cleanup.test.cjs",
        "reference": ("cd44dce", ["mods/better-sidebar/views", "mods/better-sidebar/offline.py", "mods/better-sidebar/claude_ai.py"]),
    },
}
