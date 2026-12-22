#!/bin/sh
# Copies the kanban command into ~/.local/bin, where agents and the kanban mod run it.
# Run it on every machine that has spaces with a board.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bin=${HOME}/.local/bin
command -v python3 >/dev/null 2>&1 || { echo "python3 is required" >&2; exit 1; }
if [ -e "$bin/kanban" ] && ! grep -q "The task board of a Herdr space" "$bin/kanban"; then
  echo "$bin/kanban is another program; not overwriting it" >&2
  exit 1
fi
mkdir -p "$bin"
install -m 755 "$here/kanban" "$bin/kanban"
echo "installed $bin/kanban"
