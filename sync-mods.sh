#!/usr/bin/env bash
# One-way sync: copies every mod in this repo's mods/ folder into the Herdr home as a real folder.
# Herdr does not reload a mod it reaches through a symlink, so these are copies, not links.
#
# Usage: sync-mods.sh [--home DIR] [--dry-run] [--watch [SECONDS]]
#   --home DIR     Herdr home to copy into (default: $HERDR_APP_HOME or ~/.config/herdr-app)
#   --dry-run      show what would change, copy nothing
#   --watch [N]    keep syncing, every N seconds (default 2), for live editing
#
# Only mods that are in mods/ are touched. Files the home has but the repo does not (its generated
# type files, the herdr-nvim app build, backups) are left alone.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOME_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
DRY=()
WATCH=0
INTERVAL=2

while [ $# -gt 0 ]; do
  case "$1" in
    --home) HOME_DIR="$2"; shift 2 ;;
    --dry-run) DRY=(--dry-run); shift ;;
    --watch)
      WATCH=1; shift
      if [[ "${1:-}" =~ ^[0-9]+$ ]]; then INTERVAL="$1"; shift; fi ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

command -v rsync >/dev/null 2>&1 || { echo "rsync is required" >&2; exit 1; }
[ -d "$ROOT/mods" ] || { echo "no mods/ folder in $ROOT" >&2; exit 1; }

# Patterns are relative to each mod folder (rsync sees each mod as the transfer root).
EXCLUDES=(
  --exclude='.*'
  --exclude='*.d.ts'
  --exclude='*.bak*'
  --exclude='node_modules'
  --exclude='/app'          # herdr-nvim's local build, made per machine by its install command
  --exclude='/bin'           # herdr-nvim wrapper (per machine, from its install.sh); no mod ships bin/ now
)

sync_once() {
  local src name dst out
  mkdir -p "$HOME_DIR/mods"
  for src in "$ROOT"/mods/*/; do
    name="$(basename "$src")"
    dst="$HOME_DIR/mods/$name"
    mkdir -p "$dst"
    # -r recurse, -c compare by checksum, --delete-after removes what the repo no longer has
    # (excluded names are never deleted).
    out="$(rsync -rc --delete-after --itemize-changes "${DRY[@]}" "${EXCLUDES[@]}" "$src" "$dst/")"
    printf '%s\n' "$out" | grep -E '^([<>ch.]|\*deleting)' | sed "s|^|  $name: |" || true
  done
}

if [ "$WATCH" -eq 1 ]; then
  trap 'echo; echo "sync stopped"; exit 0' INT TERM
  echo "watching $ROOT/mods -> $HOME_DIR/mods every ${INTERVAL}s (Ctrl+C to stop)"
  while true; do
    changes="$(sync_once)"
    if [ -n "$changes" ]; then
      echo "$(date '+%H:%M:%S') changed:"
      printf '%s\n' "$changes"
    fi
    sleep "$INTERVAL"
  done
else
  echo "syncing $ROOT/mods -> $HOME_DIR/mods${DRY:+ (dry run)}"
  sync_once
  echo "done"
fi
