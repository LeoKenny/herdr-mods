#!/bin/sh
# Sets the license files and NOTICE files of the mods that take code from other projects.
#
#   scripts/copy-herdr-notice.sh [path/to/herdr-app/LICENSE]
#
# - herdr-nvim and herdr-nvim-header come from ChmaraX/herdr-nvim (MIT, Adam Chmara). Their
#   LICENSE is that repo's own, copied from services/herdr-nvim/upstream/LICENSE. Herdr Desktop's
#   Apache-2.0 text goes in LICENSE-herdr-desktop, because tree.js and pane-base.js follow
#   Herdr's files and pane mods.
# - file-icons is based on Herdr Desktop's files mod, so its LICENSE is Herdr's Apache-2.0 text.
#
# Herdr's LICENSE is taken from ~/.local/share/herdr-app/LICENSE by default. It must have the
# SHA-256 of herdrdev/herdr-app's LICENSE; anything else is refused. Herdr Desktop has no NOTICE
# file of its own, so the notices here are the attribution written in this script.

set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
src=${1:-$HOME/.local/share/herdr-app/LICENSE}
expected=c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4
upstream_license="$root/services/herdr-nvim/upstream/LICENSE"

got=$(sha256sum "$src" | cut -d' ' -f1)
if [ "$got" != "$expected" ]; then
	echo "refused: $src is not herdr-app's LICENSE (sha256 $got)" >&2
	exit 1
fi
if ! head -1 "$upstream_license" | grep -qx "MIT License"; then
	echo "refused: $upstream_license is not the MIT license" >&2
	exit 1
fi

for m in herdr-nvim herdr-nvim-header; do
	cp "$upstream_license" "$root/mods/$m/LICENSE"
	cp "$src" "$root/mods/$m/LICENSE-herdr-desktop"
	echo "copied   mods/$m/LICENSE (MIT, upstream) and LICENSE-herdr-desktop"
done
cp "$src" "$root/mods/file-icons/LICENSE"
echo "copied   mods/file-icons/LICENSE (Herdr Desktop, Apache-2.0)"

# Which file beside the notice holds Herdr's licence differs per mod.
write_notice() {
	m=$1; title=$2; copyright=$3; attribution=$4; license=$5
	herdr_line="Herdr Desktop is licensed under the Apache License, Version 2.0; its LICENSE is
$license beside this file, copied by scripts/copy-herdr-notice.sh (sha256
$expected). Herdr Desktop has no NOTICE file of its own."
	{
		echo "$title"
		echo "$copyright"
		echo
		printf '%s\n' "$attribution"
		echo
		printf '%s\n' "$herdr_line"
	} >"$root/mods/$m/NOTICE"
	echo "wrote    mods/$m/NOTICE"
}

upstream_copyright="Upstream: Copyright (c) 2026 Adam Chmara, MIT (see LICENSE).
Local changes to the upstream code are in services/herdr-nvim/local-changes.patch."

write_notice herdr-nvim herdr-nvim "$upstream_copyright" "Parts of this mod follow Herdr Desktop's shipped files mod
(https://github.com/herdrdev/herdr-app). tree.js lists files the way that mod
does, and tree-parts.js carries a workaround from herdr-app (commit 558cf56,
issue #362). Those parts are noted in their own comments." LICENSE-herdr-desktop

write_notice herdr-nvim-header herdr-nvim-header "$upstream_copyright" "pane-base.js is Herdr Desktop's shipped pane mod, as herdr-nvim's install found
it (https://github.com/herdrdev/herdr-app). The rest of this mod is written for
herdr-nvim." LICENSE-herdr-desktop

write_notice file-icons file-icons "Copyright (c) 2026 cybertron288" "This mod is based on Herdr Desktop's own files mod (https://github.com/herdrdev/herdr-app),
restyled and given new features. Its icons are Material Icon Theme (MIT, copyright
(c) 2025 Material Extensions), kept in LICENSE-material-icon-theme.txt." LICENSE
