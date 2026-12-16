#!/bin/sh
# Copies the mod into the Herdr app (keeping the settings block of an installed mod.json)
# and points Claude Code's SessionStart/SessionEnd hooks at its offline.py.
#
#   ./install.sh             mod + hooks
#   ./install.sh --mod-only  only the mod
#
# The layout isn't touched: see "Install" in README.md for the blocks to use.

set -eu

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
app=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
dst=$app/mods/better-sidebar

python3 - "$repo/mods/better-sidebar" "$dst" <<'EOF'
import json, os, shutil, sys
src, dst = sys.argv[1:3]
settings = None
try:
    with open(os.path.join(dst, "mod.json")) as f:
        settings = json.load(f).get("settings")
except (OSError, ValueError):
    pass
skip = shutil.ignore_patterns("__pycache__", "gpui-kit.d.ts", "herdr.d.ts", "jsconfig.json")
if os.path.isdir(dst):
    shutil.rmtree(dst)
shutil.copytree(src, dst, ignore=skip)
if settings:
    p = os.path.join(dst, "mod.json")
    with open(p) as f:
        m = json.load(f)
    m["settings"] = settings
    with open(p, "w") as f:
        json.dump(m, f, indent=2)
        f.write("\n")
print(f"mod copied to {dst}" + (" (settings kept)" if settings else ""))
EOF

if command -v herdr-app >/dev/null 2>&1; then
	herdr-app check "$dst"
fi

[ "${1:-}" = --mod-only ] && exit 0

# Hooks: replace any `offline.py track start|end` hook (such as the old idle-agent-manager
# mod's), or add one.
python3 - "$dst/offline.py" <<'EOF'
import json, os, shutil, sys
script = sys.argv[1].replace(os.path.expanduser("~"), "$HOME", 1)
path = os.path.expanduser("~/.claude/settings.json")
try:
    with open(path) as f:
        cfg = json.load(f)
except FileNotFoundError:
    cfg = {}
hooks = cfg.setdefault("hooks", {})
changed = False
for event, action in (("SessionStart", "start"), ("SessionEnd", "end")):
    cmd = f'python3 -I "{script}" track {action}'
    found = False
    for group in hooks.setdefault(event, []):
        for h in group.get("hooks", []):
            c = h.get("command", "")
            if "offline.py" in c and f"track {action}" in c:
                found = True
                if c != cmd:
                    h["command"] = cmd
                    changed = True
    if not found:
        hooks[event].append({"hooks": [{"type": "command", "command": cmd, "timeout": 10}]})
        changed = True
if changed:
    if os.path.exists(path):
        shutil.copy2(path, path + ".bak-better-sidebar")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(cfg, f, indent=2)
        f.write("\n")
    print(f"hooks set in {path} (backup: settings.json.bak-better-sidebar)")
else:
    print("hooks already set")
EOF
