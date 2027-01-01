#!/bin/bash
# sandbox.sh WORKDIR SETTINGS CMD...: runs CMD in WORKDIR (seen as /tmp/<its name>) with SETTINGS as the
# user's Claude Code settings. The home folder is read-only except ~/.claude, whose login has to be able to
# renew itself. Hidden, because the solution of a task or the state of another run could be read there:
# ~/projects, the installed mods, the clone of this repo that the plugin marketplace keeps, transcripts, and
# ponytail's mode files. Needs only user namespaces. When CMD ends, whatever it left running is killed.
exec unshare -Urm --pid --fork --kill-child --propagation private bash -c '
set -e
W=$1; ST=$2; shift 2
C=$HOME/.claude; IN=/tmp/$(basename "$W")
mount -t proc proc /proc
mount --bind "$HOME" "$HOME"; mount -o remount,ro,bind "$HOME"
mount --bind "$C" "$C"; mount -o remount,rw,bind "$C"
mount --bind "$ST" "$C/settings.json"
mount -t tmpfs t /tmp; mkdir "$IN"
mount --bind "$W" "$IN"; mount -o remount,rw,bind "$IN"
for d in "$(dirname "$W")" "$HOME/projects" "$HOME/.config/herdr-app" "$C/projects" "$C/file-history" \
  "$C/ponytail-modes" "$C/plugins/marketplaces/herdr-mods" /run/user; do
  [ ! -d "$d" ] || mount -t tmpfs t "$d"
done
cd "$IN"
exec unshare -U --map-user='"$(id -u)"' --map-group='"$(id -g)"' "$@"' _ "$@"
