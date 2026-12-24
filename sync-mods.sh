#!/usr/bin/env bash
# One-way sync: copies every mod in this repo's mods/ folder into the Herdr home as a real folder.
# Herdr does not reload a mod it reaches through a symlink, so these are copies, not links.
#
# Usage: sync-mods.sh [--home DIR] [--dry-run] [--watch [SECONDS]]
#   --home DIR     Herdr home to copy into (default: $HERDR_APP_HOME or ~/.config/herdr-app)
#   --dry-run      show what would change, copy nothing
#   --watch [N]    keep syncing, every N seconds (default 2), for live editing
#
# Only mods that are in mods/ (folders with mod.json) are touched. In those, what is made per machine is left alone (see
# EXCLUDES: generated type files, the herdr-nvim app build and wrapper, backups, hidden files); any
# other file the repo doesn't have is deleted.
#
# The "settings" of an installed mod.json are kept: if it has a non-empty block, it replaces the repo's
# one whole, and the rest of mod.json comes from the repo. This needs python3, only for those mods;
# without it their mod.json is left as it is.
#
# An installed mod that the repo once had (its git history) and no longer has, because it was removed
# or renamed, is listed after the sync and never deleted. Without git there is no such list.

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
    -h|--help) sed -n '2,/^$/{/^#/p;}' "$0"; exit 0 ;;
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
  --exclude='__pycache__'
  --exclude='/app'          # herdr-nvim's local build, made per machine by its install command
  --exclude='/bin'           # herdr-nvim wrapper (per machine, from its install.sh); no mod ships bin/ now
)

# For an installed mod.json that mentions "settings": writes the repo's mod.json with the installed
# settings in it, and prints a line if that changes anything. Status 3: there are none to keep, so
# it is a plain copy. The file is replaced by a rename and never rsync'ed first, because Herdr
# reloads mods as files change and must not see it without the settings.
keep_settings() {
  python3 -I - "$1" "$2" "$3" "${#DRY[@]}" <<'EOF'
import json, os, stat, sys, tempfile

src, dst, name, dry = sys.argv[1:5]


def load(path):
    with open(path, encoding="utf-8-sig") as f:
        return json.load(f)


try:
    installed = load(dst)
    settings = installed.get("settings")
except (OSError, ValueError, AttributeError):
    sys.exit(3)
if not settings:
    sys.exit(3)
try:
    merged = load(src)
    merged["settings"] = settings
    # Compared as data, so that another layout of the same content is not rewritten every round.
    if json.dumps(merged, sort_keys=True) == json.dumps(installed, sort_keys=True):
        sys.exit(0)
    if dry == "0":
        # Hidden, so that rsync leaves it alone.
        fd, tmp = tempfile.mkstemp(prefix=".mod.json.", dir=os.path.dirname(dst))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(merged, f, indent=2, ensure_ascii=False)
                f.write("\n")
            os.chmod(tmp, stat.S_IMODE(os.stat(dst).st_mode))
            os.replace(tmp, dst)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
except (OSError, ValueError, TypeError) as e:
    sys.exit(f"  {name}: mod.json left as it is: {e}")
print(f"  {name}: >fc........ mod.json (installed settings kept)")
EOF
}

# Whether the installed mod.json of mod $1 may have settings to keep.
has_settings() {
  grep -qs '"settings"' "$HOME_DIR/mods/$1/mod.json"
}

sync_once() {
  local src name dst out own status
  [ "${#DRY[@]}" -gt 0 ] || mkdir -p "$HOME_DIR/mods"
  for src in "$ROOT"/mods/*/; do
    # Without mod.json it is no mod: git leaves a removed one's folder behind when an ignored file is
    # in it, and syncing that would empty the installed mod.
    [ -f "${src}mod.json" ] || continue
    name="$(basename "$src")"
    dst="$HOME_DIR/mods/$name"
    own=()
    # The pane header that herdr-nvim's install took from this machine's Herdr; the repo's copy is
    # an older one, for a machine without it.
    if [ "$name" = herdr-nvim-header ] && [ -f "$dst/pane-base.js" ]; then own=(--exclude=/pane-base.js); fi
    if has_settings "$name"; then
      status=0
      if command -v python3 >/dev/null 2>&1; then
        keep_settings "${src}mod.json" "$dst/mod.json" "$name" || status=$?
      fi
      # Anything but "none to keep" means that rsync must not touch it, also after a failure.
      [ "$status" -eq 3 ] || own+=(--exclude=/mod.json)
    fi
    # -r recurse, -c compare by checksum, --delete-after removes what the repo no longer has
    # (excluded names are never deleted).
    out="$(rsync -rc --delete-after --itemize-changes ${DRY[@]+"${DRY[@]}"} "${EXCLUDES[@]}" ${own[@]+"${own[@]}"} "$src" "$dst/")"
    printf '%s\n' "$out" | grep -E '^([<>ch.]|\*deleting)' | sed "s|^|  $name: |" || true
  done
}

# The folders of installed mods that the repo once had and no longer has, one a line. A mod is a
# folder with mod.json; the history tells these from Herdr's own mods and mods from elsewhere.
# Prints nothing without git or outside a git repository.
removed_mods() {
  local name
  git -C "$ROOT" log --full-history --no-renames --diff-filter=A --relative --format= --name-only -z -- mods 2>/dev/null |
    tr '\0' '\n' | cut -d/ -f2 | sort -u |
    while IFS= read -r name; do
      if [ -n "$name" ] && [ ! -f "$ROOT/mods/$name/mod.json" ] && [ -f "$HOME_DIR/mods/$name/mod.json" ]; then
        printf '  %s\n' "$HOME_DIR/mods/$name"
      fi
    done || true
}

report_removed() {
  [ -n "$1" ] || return 0
  echo "the repo no longer has these mods, but they are still installed:"
  printf '%s\n' "$1"
  echo "delete the folders if you don't want them"
}

# The mods whose mod.json is left as it is for want of python3, one a line. Apart from sync_once, so
# that --watch can say it once and not every round.
unmerged_mods() {
  local src name
  ! command -v python3 >/dev/null 2>&1 || return 0
  for src in "$ROOT"/mods/*/; do
    name="$(basename "$src")"
    if [ -f "${src}mod.json" ] && has_settings "$name"; then printf '  %s\n' "$name"; fi
  done
}

report_unmerged() {
  [ -n "$1" ] || return 0
  echo "python3 is missing: these mods have settings, so their mod.json was not synced:" >&2
  printf '%s\n' "$1" >&2
}

if [ "$WATCH" -eq 1 ]; then
  trap 'echo; echo "sync stopped"; exit 0' INT TERM
  echo "watching $ROOT/mods -> $HOME_DIR/mods every ${INTERVAL}s (Ctrl+C to stop)"
  listed=""
  warned=""
  while true; do
    changes="$(sync_once)"
    if [ -n "$changes" ]; then
      echo "$(date '+%H:%M:%S') changed:"
      printf '%s\n' "$changes"
    fi
    kept="$(unmerged_mods)"
    if [ "$kept" != "$warned" ]; then
      report_unmerged "$kept"
      warned="$kept"
    fi
    gone="$(removed_mods)"
    if [ "$gone" != "$listed" ]; then
      report_removed "$gone"
      listed="$gone"
    fi
    sleep "$INTERVAL"
  done
else
  echo "syncing $ROOT/mods -> $HOME_DIR/mods${DRY:+ (dry run)}"
  sync_once
  report_unmerged "$(unmerged_mods)"
  report_removed "$(removed_mods)"
  echo "done"
fi
