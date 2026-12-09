#!/usr/bin/env bash
#
# rename-code-dir.sh — one-time, macOS: rename ~/code to ~/Code, then carry over what stored
# the old spelling: git worktree links, mise trust, Claude Code project folders.
#
# A case-only rename is a no-op on macOS's case-insensitive disk, hence the two-step mv.
# mise trust is re-granted only where the file is unchanged since it was trusted; anything
# edited since is listed for review rather than trusted blind.
set -euo pipefail

old="$HOME/code"
new="$HOME/Code"
trust_dir="${MISE_STATE_DIR:-$HOME/.local/state/mise}/trusted-configs"

[ "$(uname)" = Darwin ] || { echo "✗ macOS only." >&2; exit 1; }
if ls "$HOME" | grep -qx Code; then echo "✓ ~/Code is already spelled Code."; exit 0; fi
ls "$HOME" | grep -qx code || { echo "✗ No ~/code to rename." >&2; exit 1; }

read -r -p "Quit herdr, editors, dev servers and other Claude sessions first. Rename ~/code to ~/Code now? [y/N] " ok
[ "$ok" = y ] || { echo "Nothing changed."; exit 1; }

mains=()
while IFS= read -r gitdir; do
  [ -d "$gitdir/worktrees" ] && mains+=("${new}${gitdir#"$old"}")
done < <(find "$old" -maxdepth 5 -name node_modules -prune -o -type d -name .git -print -prune 2>/dev/null)

tmp="$HOME/code.rename-$$"
mv "$old" "$tmp"
mv "$tmp" "$new"
echo "✓ Renamed to $new"

# Not `git worktree repair`: it leaves a link alone while it still resolves, and the
# lowercase one does, so `git worktree list` would keep handing out ~/code paths.
for gitdir in ${mains[@]+"${mains[@]}"}; do
  count=0
  for link in "$gitdir"/worktrees/*/gitdir; do
    [ -f "$link" ] || continue
    wt_git="$(cat "$link")"
    wt_git="${wt_git/#$old\//$new/}"
    printf '%s\n' "$wt_git" > "$link"
    [ -f "$wt_git" ] && OLD="$old/" NEW="$new/" perl -pi -e 's{^gitdir: \Q$ENV{OLD}\E}{gitdir: $ENV{NEW}}' "$wt_git"
    count=$((count + 1))
  done
  echo "✓ Relinked $count worktree(s) for ${gitdir%/.git}"
done

stale=()
if [ -d "$trust_dir" ] && command -v mise >/dev/null; then
  for link in "$trust_dir"/*; do
    [ -L "$link" ] || continue
    target="$(readlink "$link")"
    case "$target" in "$old"/*) ;; *) continue ;; esac
    file="${new}${target#"$old"}"
    if [ -d "$file" ]; then
      while IFS= read -r cfg; do stale+=("$cfg"); done < <(
        cd "$file" && mise trust --show 2>/dev/null | sed -n "s|^~|$HOME|; s|: untrusted$||p")
      continue
    fi
    [ -f "$file" ] || continue
    if [ "$(shasum -a 256 "$file" | cut -d' ' -f1)" = "$(cat "$link.hash" 2>/dev/null)" ]; then
      (cd "$(dirname "$file")" && mise trust "$file" >/dev/null 2>&1) && continue
    fi
    stale+=("$file")
  done
  echo "✓ Carried mise trust over for unchanged files"
fi

projects="$HOME/.claude/projects"
prefix="$(printf '%s' "$HOME" | tr '/.' '--')-code"
if [ -d "$projects" ]; then
  for dir in "$projects/$prefix" "$projects/$prefix"-*; do
    [ -d "$dir" ] || continue
    base="${dir##*/}"
    renamed="${base/#$prefix/$(printf '%s' "$HOME" | tr '/.' '--')-Code}"
    mv "$dir" "$projects/$base.rename-$$"
    mv "$projects/$base.rename-$$" "$projects/$renamed"
  done
  echo "✓ Renamed Claude Code project folders"
fi

if [ ${#stale[@]} -gt 0 ]; then
  echo
  echo "• Not trusted after the rename — review, then \`mise trust <path>\` each:"
  printf '    %s\n' "${stale[@]}" | sort -u
fi
echo
echo "Done. herdr's session.json still holds lowercase cwds; it resolves and rewrites itself."
