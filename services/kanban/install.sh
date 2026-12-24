#!/bin/sh
# Copies the kanban command into ~/.local/bin, where agents and the kanban mod run it, and adds its
# hook to Claude Code's settings, so that cards move by themselves. Also copies the /idea skill, which
# files postponed ideas as cards, into ~/.claude/skills, and what secure cards need into ~/.local/share/herdr-kanban.
# Run it on every machine that has spaces with a board.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bin=${HOME}/.local/bin
command -v python3 >/dev/null 2>&1 || { echo "python3 is required" >&2; exit 1; }
if [ -e "$bin/kanban" ] && ! grep -q "The task board of a Herdr space" "$bin/kanban"; then
  echo "$bin/kanban is another program; not overwriting it" >&2
  exit 1
fi
skill=${HOME}/.claude/skills/idea
if [ -e "$skill" ] && ! grep -qs "kanban idea" "$skill/SKILL.md"; then
  echo "$skill is another skill; not overwriting it" >&2
  exit 1
fi
mkdir -p "$bin"
install -m 755 "$here/kanban" "$bin/kanban"
echo "installed $bin/kanban"
# What secure cards need: the container's image, and the part of the command that runs it.
program=${XDG_DATA_HOME:-$HOME/.local/share}/herdr-kanban/program
mkdir -p "$program"
for file in Dockerfile kanban-in-box secure.py copies.py; do install -m 644 "$here/secure/$file" "$program/$file"; done
echo "installed $program"
mkdir -p "$skill"
install -m 644 "$here/skills/idea/SKILL.md" "$skill/SKILL.md"
echo "installed $skill"

# The hook. Other hooks stay as they are; running this again changes nothing.
python3 -I - <<'EOF_HOOK'
import json, os, shutil, sys
COMMAND = 'python3 -I "$HOME/.local/bin/kanban" hook'
EVENTS = {
    "SessionStart": "startup|resume|clear",
    "UserPromptSubmit": None,
    "PreToolUse": "AskUserQuestion",
    "PostToolUse": None,
    "PostToolUseFailure": None,
    "Notification": "permission_prompt",
    "Stop": None,
    "StopFailure": None,
}
path = os.path.realpath(os.path.expanduser("~/.claude/settings.json"))
changed = False
try:
    try:
        with open(path, encoding="utf-8") as f:
            settings = json.load(f)
    except FileNotFoundError:
        settings = {}
    hooks = settings.setdefault("hooks", {})
    for event, matcher in EVENTS.items():
        groups = hooks.setdefault(event, [])
        there = [g for g in groups if any(h.get("command") == COMMAND for h in g.get("hooks", []))]
        if there:
            # An older version may have asked for less. A group with other hooks in it is theirs, too.
            for g in there:
                if g.get("matcher") != matcher and len(g["hooks"]) == 1 and event == "SessionStart":
                    g["matcher"] = matcher
                    changed = True
            continue
        group = {"hooks": [{"type": "command", "command": COMMAND, "timeout": 10}]}
        groups.append({"matcher": matcher, **group} if matcher else group)
        changed = True
except (ValueError, AttributeError, TypeError) as e:
    sys.exit(f"{path} can't be read ({e}); it was left as it is, so cards won't move by themselves")
if changed:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    backup = ""
    if os.path.exists(path):
        shutil.copy2(path, path + ".bak-kanban")
        backup = f" (the settings before it: {os.path.basename(path)}.bak-kanban)"
    with open(path + ".tmp-kanban", "w", encoding="utf-8") as f:
        json.dump(settings, f, indent=2, ensure_ascii=False)
        f.write("\n")
    if os.path.exists(path):
        shutil.copymode(path, path + ".tmp-kanban")
    os.replace(path + ".tmp-kanban", path)
    print(f"hook added to {path}{backup}")
else:
    print("hook already there")
EOF_HOOK
