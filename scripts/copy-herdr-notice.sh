#!/bin/sh
# Copies Herdr Desktop's Apache-2.0 LICENSE into the mods that carry its code (herdr-nvim and
# herdr-nvim-header), and writes their NOTICE files to say so.
#
#   scripts/copy-herdr-notice.sh [path/to/LICENSE]
#
# Default source: the LICENSE the installed Herdr Desktop ships, ~/.local/share/herdr-app/LICENSE.
# It must have the SHA-256 of herdrdev/herdr-app's LICENSE; anything else is refused, so a copy
# is never taken from an unknown file. Herdr Desktop has no NOTICE file of its own, so the notice
# is the attribution written here, with that hash.

set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
src=${1:-$HOME/.local/share/herdr-app/LICENSE}
expected=c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4

got=$(sha256sum "$src" | cut -d' ' -f1)
if [ "$got" != "$expected" ]; then
	echo "refused: $src is not herdr-app's LICENSE (sha256 $got)" >&2
	exit 1
fi

for m in herdr-nvim herdr-nvim-header; do
	cp "$src" "$root/mods/$m/LICENSE"
	echo "copied   mods/$m/LICENSE"
done

cat >"$root/mods/herdr-nvim/NOTICE" <<NOTICE
herdr-nvim
Copyright 2026 LeoKenny

Parts of this mod follow Herdr Desktop's shipped files mod
(https://github.com/herdrdev/herdr-app). tree.js lists files the way that mod
does, and tree-parts.js carries a workaround from herdr-app (commit 558cf56,
issue #362). Those parts are noted in their own comments.

Herdr Desktop is licensed under the Apache License, Version 2.0; its LICENSE,
copied here by scripts/copy-herdr-notice.sh (sha256
$expected), is LICENSE beside this file. Herdr Desktop has no NOTICE file of its own.
NOTICE
echo "wrote    mods/herdr-nvim/NOTICE"

cat >"$root/mods/herdr-nvim-header/NOTICE" <<NOTICE
herdr-nvim-header
Copyright 2026 LeoKenny

pane-base.js is Herdr Desktop's shipped pane mod, as herdr-nvim's install found
it (https://github.com/herdrdev/herdr-app). The rest of this mod is written for
herdr-nvim.

Herdr Desktop is licensed under the Apache License, Version 2.0; its LICENSE,
copied here by scripts/copy-herdr-notice.sh (sha256
$expected), is LICENSE beside this file. Herdr Desktop has no NOTICE file of its own.
NOTICE
echo "wrote    mods/herdr-nvim-header/NOTICE"
