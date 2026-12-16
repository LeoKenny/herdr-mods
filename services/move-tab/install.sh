#!/bin/sh
# Copies herdr-move-tab into ~/.local/bin, where mods/move-tab runs it.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bin=${HOME}/.local/bin
mkdir -p "$bin"
install -m 755 "$here/herdr-move-tab" "$bin/herdr-move-tab"
echo "installed $bin/herdr-move-tab"
