#!/usr/bin/env bash
# Installs herdr-nvim's app part from upstream/ with local-changes.patch applied, so that the
# patch's Lua reaches this machine. upstream/ is never edited: the patch goes into a temporary copy,
# and the copy's herdr-app/install.sh does the install, with the arguments given here.
#
#   services/herdr-nvim/install.sh               install or upgrade (the Herdr app open)
#   services/herdr-nvim/install.sh --uninstall
#   services/herdr-nvim/install.sh --help        every argument
#
# An install without --binary first builds herdr-nvim in upstream/ itself (cargo build --release),
# so the build is kept for the next time.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
upstream=$here/upstream

die() { echo "herdr-nvim: $*" >&2; exit 1; }

# Only an install that names no --binary needs a build. --uninstall, --help and anything the
# installer would refuse go to it as they are.
build=1 binary= option=
for arg in "$@"; do
  if [ -n "$option" ]; then
    [ "$option" != --binary ] || binary=$arg
    option=
    continue
  fi
  case $arg in
    --home|--app-bin|--binary|--panel-width|--tree) option=$arg ;;
    --force|--install-nvim) ;;
    *) build= ;;
  esac
done
if [ -n "$option" ] || [ -n "$binary" ]; then build=; fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Everything but the build output, which is large and not needed.
shopt -s dotglob nullglob
for entry in "$upstream"/*; do
  [ "${entry##*/}" = target ] || cp -R "$entry" "$work/"
done
# --forward: a change that upstream already has is never taken out again; this stops instead.
patch -p1 -s --forward -d "$work" -i "$here/local-changes.patch" >&2 ||
  die "local-changes.patch does not apply to upstream/; nothing installed"
# patch keeps a copy of a file it had to shift lines in: not part of what gets installed.
find "$work" -name '*.orig' -delete

if [ -n "$build" ]; then
  (cd "$upstream" && cargo build --release --quiet --target-dir "$upstream/target") ||
    die "cargo build failed; nothing installed"
  set -- "$@" --binary "$upstream/target/release/herdr-nvim"
fi

# Run from the caller's folder, so a relative --binary or --home means what it says.
bash "$work/herdr-app/install.sh" "$@"
