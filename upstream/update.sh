#!/bin/sh
# Brings in a newer Better Sidebar from upstream (munza/herdr-mods).
#
#   upstream/update.sh [commit]   default: the latest on main
#
# upstream/better-sidebar is the untouched copy at upstream/COMMIT. Each file of the mod
# (mods/better-sidebar) and its tests (upstream's tests/ go to tests/better-sidebar/) is merged
# three ways: the old copy is the base, the new one is theirs, ours is ours (git merge-file).
# A file only upstream changed is taken as is; one only we changed is kept. Conflicts are left
# marked in the file and listed; the snapshot and COMMIT are updated either way, so fix the
# marked files, run the tests and `herdr-app check mods/better-sidebar`, then commit.

set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
cd "$root"
repo=https://github.com/munza/herdr-mods
old=$(cat upstream/COMMIT)

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git clone -q "$repo" "$tmp/hm"
[ -n "${1:-}" ] && git -C "$tmp/hm" checkout -q "$1"
new=$(git -C "$tmp/hm" rev-parse HEAD)
if [ "$old" = "$new" ]; then
	echo "already at $new"
	exit 0
fi
src=$tmp/hm/better-sidebar
base=upstream/better-sidebar
conflicts=""

same() { cmp -s "$1" "$2"; }

# Where a file of upstream's tree lives in this repo.
ours_path() {
	case "$1" in
		tests/*) echo "tests/better-sidebar/${1#tests/}" ;;
		*) echo "$1" ;;
	esac
}

# Upstream's own tree, file by file, for the parts we carry.
for part in mods/better-sidebar tests; do
	[ -d "$src/$part" ] || continue
	for theirs in $(cd "$src" && find "$part" -type f | sort); do
		b=$base/$theirs
		ours=$(ours_path "$theirs")
		t=$src/$theirs
		if [ ! -e "$ours" ]; then
			mkdir -p "$(dirname "$ours")"
			cp "$t" "$ours"
			echo "added    $ours"
		elif [ -e "$b" ] && same "$ours" "$b"; then
			same "$ours" "$t" || { cp "$t" "$ours"; echo "updated  $ours"; }
		elif [ -e "$b" ] && same "$t" "$b"; then
			:
		elif same "$ours" "$t"; then
			:
		else
			empty=$tmp/empty
			: >"$empty"
			[ -e "$b" ] || b=$empty
			if git merge-file -L ours -L "upstream $(echo "$old" | cut -c1-7)" -L "upstream $(echo "$new" | cut -c1-7)" "$ours" "$b" "$t"; then
				echo "merged   $ours"
			else
				conflicts="$conflicts $ours"
				echo "CONFLICT $ours"
			fi
		fi
	done
	# Removed upstream: dropped here too unless we changed it.
	[ -d "$base/$part" ] || continue
	for gone in $(cd "$base" && find "$part" -type f | sort); do
		[ -e "$src/$gone" ] && continue
		ours=$(ours_path "$gone")
		[ -e "$ours" ] || continue
		if same "$ours" "$base/$gone"; then
			rm "$ours"
			echo "removed  $ours"
		else
			echo "KEPT     $ours (removed upstream, changed here)"
		fi
	done
done

rm -rf "$base"
cp -r "$src" "$base"
cp "$tmp/hm/LICENSE" "$tmp/hm/NOTICE" upstream/
echo "$new" >upstream/COMMIT
echo
echo "upstream: $old -> $new"
if [ -n "$conflicts" ]; then
	echo "fix the conflicts in:$conflicts"
	exit 1
fi
echo "now run: node --test tests/better-sidebar && python3 -I -m unittest discover -s tests/better-sidebar && herdr-app check mods/better-sidebar"
