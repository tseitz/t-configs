#!/usr/bin/env bash
# Sync editor extensions for VS Code and Cursor from the shared extension lists.
# Idempotent and add-only: installs missing extensions, never uninstalls.
#
# Usage: ./scripts/sync-editor-extensions.sh [--check] [--cursor-only] [--vscode-only]
#        --check       Report missing extensions, change nothing
#        --cursor-only Only sync Cursor extensions
#        --vscode-only Only sync VS Code extensions

set -euo pipefail

if (( BASH_VERSINFO[0] < 4 )); then
  echo "[err]  needs bash 4+ (this is $BASH_VERSION): brew install bash" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
EDITORS_DIR="$REPO_DIR/dotfiles/.config/editors"

# Colors
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[0;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info()    { echo -e "${BLUE}[info]${NC} $1"; }
success() { echo -e "${GREEN}[ok]${NC}   $1"; }
warn()    { echo -e "${YELLOW}[warn]${NC} $1"; }
error()   { echo -e "${RED}[err]${NC}  $1"; }

CHECK_ONLY=false
CURSOR_ONLY=false
VSCODE_ONLY=false
for arg in "$@"; do
  [[ "$arg" == "--check"       ]] && CHECK_ONLY=true
  [[ "$arg" == "--cursor-only" ]] && CURSOR_ONLY=true
  [[ "$arg" == "--vscode-only" ]] && VSCODE_ONLY=true
done

# Parse extension list files (strip comments and blank lines)
parse_extensions() {
  local file="$1"
  [ -f "$file" ] || return 0
  sed -e 's/#.*//' -e 's/[[:space:]]//g' "$file" | grep -v '^$' || true
}

# Get installed extensions for an editor
installed_extensions() {
  local cmd="$1"
  "$cmd" --list-extensions 2>/dev/null | tr '[:upper:]' '[:lower:]' || true
}

# Install missing extensions for an editor
sync_extensions() {
  local name="$1" cmd="$2" skip_file="$3" extra_file="$4"
  local installed ext missing=0
  local ok=0 added=0 failed=0 skipped=0

  if ! command -v "$cmd" &>/dev/null; then
    info "$name not installed — skipping extension sync"
    return 0
  fi

  info "Syncing $name extensions..."

  # Build skip list (lowercase for case-insensitive matching)
  local -A skip_set=()
  while IFS= read -r ext; do
    [ -n "$ext" ] && skip_set["${ext,,}"]="1"
  done < <(parse_extensions "$skip_file")

  # Build installed set (lowercase)
  local -A installed_set=()
  while IFS= read -r ext; do
    [ -n "$ext" ] && installed_set["${ext,,}"]="1"
  done < <(installed_extensions "$cmd")

  # Collect extensions to check: shared + extra
  local extensions=()
  while IFS= read -r ext; do
    [ -n "$ext" ] && extensions+=("$ext")
  done < <(parse_extensions "$EDITORS_DIR/extensions.txt")
  while IFS= read -r ext; do
    [ -n "$ext" ] && extensions+=("$ext")
  done < <(parse_extensions "$extra_file")

  # Check each extension
  for ext in "${extensions[@]}"; do
    local ext_lower="${ext,,}"
    # Skip if in skip list
    if [[ -n "${skip_set[$ext_lower]:-}" ]]; then
      skipped=$((skipped + 1))
      continue
    fi
    # Already installed
    if [[ -n "${installed_set[$ext_lower]:-}" ]]; then
      ok=$((ok + 1))
      continue
    fi
    # Missing — install or report
    if $CHECK_ONLY; then
      warn "missing: $ext"
      missing=$((missing + 1))
    else
      if "$cmd" --install-extension "$ext" >/dev/null 2>&1; then
        success "installed: $ext"
        added=$((added + 1))
      else
        warn "failed to install: $ext"
        failed=$((failed + 1))
      fi
    fi
  done

  # Summary
  if $CHECK_ONLY; then
    if (( missing == 0 )); then
      success "$name: all $ok extensions installed ($skipped skipped)"
    else
      warn "$name: $ok installed, $missing missing ($skipped skipped)"
    fi
  else
    if (( failed > 0 )); then
      warn "$name: $ok ok, $added added, $failed failed ($skipped skipped)"
    else
      success "$name: $ok ok, $added added ($skipped skipped)"
    fi
  fi
}

# Main
if ! $VSCODE_ONLY; then
  sync_extensions "Cursor" "cursor" \
    "$EDITORS_DIR/extensions.cursor-skip.txt" \
    "$EDITORS_DIR/extensions.cursor-only.txt"
fi

if ! $CURSOR_ONLY; then
  sync_extensions "VS Code" "code" \
    "" \
    "$EDITORS_DIR/extensions.cursor-skip.txt"
fi
