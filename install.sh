#!/usr/bin/env bash
set -euo pipefail

# ============================================
# t-configs bootstrap script
# ============================================
# Idempotent — safe to run multiple times.
#
# Usage: ./install.sh           # interactive (prompts per step)
#        ./install.sh --yes     # non-interactive (run everything)
#        ./install.sh --sync    # non-interactive, ADD-ONLY (see below)
#        ./install.sh --check   # report drift, change nothing
#        ./install.sh --dry-run # list the steps, change nothing
#        ./install.sh --verbose # also print already-correct symlinks
#        ./install.sh --sync-settings # add base settings keys this machine lacks
#        ./install.sh --links   # symlinks only, add-only (no brew/mise/plugins)
#        ./install.sh --work    # mark this a work machine (once, then sticky)
#
# --sync is the "get this machine back in line with my other one" mode. It runs
# every step non-interactively, but refuses the one destructive branch: if a real
# file or a link to somewhere else already occupies a symlink destination, it
# reports the drift and moves on instead of backing the file up and replacing it.
# So it only ever ADDS what's missing. Use a full ./install.sh to take over a
# destination that already has local content. (Removing a dangling or legacy
# directory *symlink* is still add-only: a symlink holds no content to lose.)
#
# --links is --sync restricted to step 6. --sync also runs brew, mise, plugin
# installs and settings seeding, which is too much to re-link skills.
#
# --work writes the dotfiles/.work-machine marker, which makes settings.work.json
# (work-only plugins and marketplaces) merge over the shared base. Pass it on the
# FIRST install of a work machine; the marker is sticky, so later runs need no
# flag. Work-ness is NOT inferred from .gitconfig-work — step 7 seeds that file
# with a placeholder email, so at first-install time it always looks personal.
# ============================================

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
DOTFILES_DIR="$REPO_DIR/dotfiles"

# ------------------------------------------
# Platform detection
# ------------------------------------------
# Arch has every Brewfile.wsl package in its own repos, so brew would shadow
# /usr/bin. IS_OMARCHY is deliberately narrower than IS_ARCH: it gates only the
# paths Omarchy itself owns.
IS_MACOS=false; IS_ARCH=false; IS_OMARCHY=false
if [[ "$OSTYPE" == darwin* ]]; then
  IS_MACOS=true
elif [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  [[ "${ID:-}" == arch || "${ID_LIKE:-}" == *arch* ]] && IS_ARCH=true
  [[ "${ID:-}" == omarchy ]] && IS_OMARCHY=true
fi

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

info()    { echo -e "${BLUE}[info]${NC} $1"; }
success() { echo -e "${GREEN}[ok]${NC}   $1"; }
warn()    { echo -e "${YELLOW}[warn]${NC} $1"; }
error()   { echo -e "${RED}[err]${NC}  $1"; }

# ------------------------------------------
# Flags
# ------------------------------------------
YES_ALL=false
DRY_RUN=false
SYNC_ONLY=false
CHECK_ONLY=false
SYNC_LISTS=false
SYNC_SETTINGS=false
LINKS_ONLY=false
VERBOSE=false
WORK_FLAG=false
for arg in "$@"; do
  [[ "$arg" == "--yes"     || "$arg" == "-y" ]] && YES_ALL=true
  [[ "$arg" == "--dry-run" || "$arg" == "-n" ]] && DRY_RUN=true
  [[ "$arg" == "--verbose" || "$arg" == "-v" ]] && VERBOSE=true
  [[ "$arg" == "--sync"    || "$arg" == "-s" ]] && { SYNC_ONLY=true; YES_ALL=true; }
  [[ "$arg" == "--check"   || "$arg" == "-c" ]] && CHECK_ONLY=true
  [[ "$arg" == "--sync-lists"                ]] && SYNC_LISTS=true
  [[ "$arg" == "--sync-settings"             ]] && SYNC_SETTINGS=true
  [[ "$arg" == "--links"                     ]] && { LINKS_ONLY=true; SYNC_ONLY=true; YES_ALL=true; }
  [[ "$arg" == "--work"                      ]] && WORK_FLAG=true
done

# Work-machine marker. Gitignored for the same reason as .gitconfig-work: this
# repo is public, and which machine is the work one is not the internet's
# business. Sticky, so --work is a one-time flag rather than something to
# remember on every run.
WORK_MARKER="$DOTFILES_DIR/.work-machine"
# The work root counts too: without the marker a work machine would be treated as
# personal and get the personal-only tools.
is_work_machine() { [ -f "$WORK_MARKER" ] || [ -d "$HOME/Code/presentation" ]; }

# Role overlay: plugins and marketplaces for this machine's role only. Work gets
# settings.work.json; personal gets settings.personal.json, which the work
# machine ignores.
role_overlay() {
  if is_work_machine; then echo "$DOTFILES_DIR/.claude/settings.work.json"
  else echo "$DOTFILES_DIR/.claude/settings.personal.json"; fi
}

if $WORK_FLAG && ! $CHECK_ONLY && ! $DRY_RUN && [ ! -f "$WORK_MARKER" ]; then
  echo "Work machine. Created by install.sh --work; delete this file to go back to personal." > "$WORK_MARKER"
fi

# The shared base, plus the role overlay. Deep-merged so the
# work file only has to carry the keys that differ (plugins, marketplaces) rather
# than restating the whole baseline.
merge_settings() {
  local files=("$DOTFILES_DIR/.claude/settings.base.json")
  files+=("$(role_overlay)")
  python3 - "${files[@]}" <<'PY'
import json, sys

def merge(base, overlay):
    out = dict(base)
    for key, value in overlay.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = merge(out[key], value)
        else:
            out[key] = value
    return out

result = {}
for path in sys.argv[1:]:
    try:
        with open(path) as fh:
            result = merge(result, json.load(fh))
    except FileNotFoundError:
        pass
print(json.dumps(result, indent=2))
PY
}

# The WANTED plugin list: every enabledPlugins key set to true, from the base plus
# the role overlay. This replaced installed_plugins.json, which is gitignored and
# so was never present on the fresh clone it was supposed to bootstrap — step 9
# read an absent file and silently installed nothing. settings.base.json is
# tracked, so this list actually travels. A `false` entry is a recorded opinion
# ("tried it, don't want it"), not an install target.
wanted_plugins() {
  local files=("$DOTFILES_DIR/.claude/settings.base.json")
  files+=("$(role_overlay)")
  python3 - "${files[@]}" <<'PY'
import json, sys
wanted = {}
for path in sys.argv[1:]:
    try:
        with open(path) as fh:
            wanted.update(json.load(fh).get("enabledPlugins", {}))
    except FileNotFoundError:
        pass
for name, enabled in sorted(wanted.items()):
    if enabled:
        print(name)
PY
}

# --sync-lists: append base entries this machine is missing from the additive
# allow-lists in settings.json, then register their marketplaces and install
# their plugins. Runs alone and exits — it must not drag the whole installer
# along, and it is the only path allowed to edit a machine-owned settings.json.
if ${SYNC_LISTS:-false}; then
  node "$DOTFILES_DIR/.claude/scripts/settings-drift.js" --apply || exit $?
  if command -v claude &>/dev/null; then
    node "$DOTFILES_DIR/.claude/scripts/sync-plugins.js"
    exit $?
  fi
  echo "claude CLI not in PATH — marketplaces and plugins not synced" >&2
  exit 1
fi

# --sync-settings: add base top-level keys this machine has no entry for. Same
# standalone shape as --sync-lists.
if ${SYNC_SETTINGS:-false}; then
  node "$DOTFILES_DIR/.claude/scripts/settings-drift.js" --seed
  exit $?
fi

# ------------------------------------------
# Brew PATH — run unconditionally so step 2
# works even when step 1 is skipped
# ------------------------------------------
brew_shellenv() {
  $IS_ARCH && return 0   # Arch uses pacman; there is no brew to put on PATH
  if [[ "$OSTYPE" == linux* ]]; then
    eval "$(/home/linuxbrew/.linuxbrew/bin/brew shellenv 2>/dev/null)" || true
  else
    eval "$(/opt/homebrew/bin/brew shellenv 2>/dev/null)" || true
  fi
}
brew_shellenv

# ------------------------------------------
# Step runner — prompts unless --yes/--dry-run
# ------------------------------------------
FAILED_STEPS=()

run_step() {
  local label="$1"
  local fn="$2"

  if $DRY_RUN; then
    echo -e "${CYAN}▶ [dry-run] $label${NC}"
    return
  fi

  if $YES_ALL; then
    echo -e "\n${CYAN}▶ $label${NC}"
  else
    echo ""
    printf "${CYAN}▶ $label${NC} — run this step? [y/N] "
    read -r answer </dev/tty
    case "$answer" in
      [yY]*) ;;
      *) info "Skipping: $label"; return ;;
    esac
  fi

  # Do not make this subshell the condition of an `if`. Bash suspends `set -e`
  # for a tested command, and the suspension reaches inside the subshell that
  # re-arms it, so every step would run past its own failures.
  local status=0
  set +e
  ( set -euo pipefail; $fn )
  status=$?
  set -e

  if (( status != 0 )); then
    error "Step failed: $label"
    FAILED_STEPS+=("$label")
  fi
}

# ------------------------------------------
# 1. Install Homebrew
# ------------------------------------------
step_homebrew() {
  if $IS_ARCH; then
    success "Arch — packages come from pacman, skipping Homebrew"
  elif command -v brew &>/dev/null; then
    success "Homebrew already installed"
  else
    info "Installing Homebrew..."
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    success "Homebrew installed"
    brew_shellenv   # so brew is in PATH immediately after a fresh install
  fi
}

# ------------------------------------------
# 2. Install Homebrew packages
# ------------------------------------------
# One package line per non-blank, non-comment line of the Pacfile.
pacfile_packages() { sed -e 's/#.*//' -e 's/[[:space:]]//g' "$REPO_DIR/Pacfile" | grep -v '^$'; }

step_packages() {
  if $IS_ARCH; then
    [ -f "$REPO_DIR/Pacfile" ] || { warn "No Pacfile found, skipping"; return 0; }
    # Resolve what is actually missing first. `pacman -S --needed` is already
    # idempotent, but it still needs root — so asking it to install a fully
    # satisfied list makes a no-op re-run prompt for a password for nothing.
    local missing=() pkg
    while IFS= read -r pkg; do
      pacman -T "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
    done < <(pacfile_packages)
    if (( ${#missing[@]} == 0 )); then
      success "Pacfile already satisfied — nothing to install"
      return 0
    fi
    info "Installing ${#missing[@]} missing package(s) via pacman: ${missing[*]}"
    sudo pacman -S --needed "${missing[@]}"
    success "pacman packages installed"
    return 0
  fi
  if [[ "$OSTYPE" == linux* ]] && [ -f "$REPO_DIR/Brewfile.wsl" ]; then
    BREWFILE="$REPO_DIR/Brewfile.wsl"
  else
    BREWFILE="$REPO_DIR/Brewfile"
  fi
  if [ -f "$BREWFILE" ]; then
    info "Installing Homebrew packages from $(basename "$BREWFILE")..."
    brew bundle --file="$BREWFILE"
    success "Homebrew packages installed"
  else
    warn "No Brewfile found, skipping"
  fi
}

# ------------------------------------------
# 3. Install oh-my-zsh
# ------------------------------------------
step_ohmyzsh() {
  # Test for the loader, not the directory: steps 4 and 5 create ~/.oh-my-zsh
  # as a side effect of cloning into $ZSH_CUSTOM, so a directory test passes on
  # an empty husk and .zshrc then fails to source on every start.
  if [ -f "$HOME/.oh-my-zsh/oh-my-zsh.sh" ]; then
    success "oh-my-zsh already installed"
    return 0
  fi
  # The upstream installer refuses to run without zsh on PATH, which is exactly
  # the case on a fresh box before the package step has run.
  if ! command -v zsh &>/dev/null; then
    error "zsh is not installed — run the package step first, then re-run"
    return 1
  fi
  # The upstream installer aborts outright when $ZSH already exists, so a husk
  # left by steps 4/5 blocks the install forever. Clear it — but carry custom/
  # across, since that is where those steps put the plugins and the theme.
  local stash=""
  if [ -d "$HOME/.oh-my-zsh" ]; then
    warn "~/.oh-my-zsh exists but has no oh-my-zsh.sh — reinstalling over the husk"
    if [ -d "$HOME/.oh-my-zsh/custom" ]; then
      stash="$(mktemp -d "${TMPDIR:-/tmp}/omz-custom.XXXXXX")"
      mv "$HOME/.oh-my-zsh/custom" "$stash/custom"
    fi
    rm -rf "$HOME/.oh-my-zsh"
  fi
  info "Installing oh-my-zsh..."
  # KEEP_ZSHRC: the installer otherwise moves our symlinked .zshrc aside and
  # drops its own template in place, undoing step 7.
  KEEP_ZSHRC=yes RUNZSH=no CHSH=no \
    sh -c "$(curl -fsSL https://raw.githubusercontent.com/ohmyzsh/ohmyzsh/master/tools/install.sh)" "" --unattended
  if [ -n "$stash" ]; then
    rm -rf "$HOME/.oh-my-zsh/custom"
    mv "$stash/custom" "$HOME/.oh-my-zsh/custom"
    rmdir "$stash"
    info "restored ~/.oh-my-zsh/custom (plugins and theme)"
  fi
  success "oh-my-zsh installed"
}

# ------------------------------------------
# 4. Install oh-my-zsh custom plugins
# ------------------------------------------
step_omz_plugins() {
  ZSH_CUSTOM="${ZSH_CUSTOM:-$HOME/.oh-my-zsh/custom}"

  install_omz_plugin() {
    local name="$1"
    local url="$2"
    local plugin_dir="$ZSH_CUSTOM/plugins/$name"
    if [ -d "$plugin_dir" ]; then
      success "Plugin '$name' already installed"
    else
      info "Installing oh-my-zsh plugin: $name..."
      git clone "$url" "$plugin_dir"
      success "Plugin '$name' installed"
    fi
  }

  install_omz_plugin "zsh-syntax-highlighting" "https://github.com/zsh-users/zsh-syntax-highlighting.git"
  install_omz_plugin "zsh-autosuggestions" "https://github.com/zsh-users/zsh-autosuggestions.git"
}

# ------------------------------------------
# 5. Install mise runtimes
# ------------------------------------------
step_mise() {
  if command -v mise &>/dev/null; then
    info "Installing default runtimes via mise (global config from the repo)..."
    # Linked here as well as in step 6: this step runs first, and installing before
    # the link exists would skip every global tool on a fresh machine.
    ensure_dir "$HOME/.config/mise"
    create_symlink "$DOTFILES_DIR/.config/mise/config.toml" "$HOME/.config/mise/config.toml"
    (cd "$REPO_DIR" && mise install)
    success "mise runtimes installed"
  else
    warn "mise not found, skipping runtime install (run install.sh again after opening a new terminal)"
  fi
}

# ------------------------------------------
# 6. Create symlinks
# ------------------------------------------
LINKS_OK=0; LINKS_ADDED=0; LINKS_DRIFT=0; LINKS_ABSENT=0

# --check must not touch the disk, and creating an empty parent dir counts.
ensure_dir() { $CHECK_ONLY || mkdir -p "$@"; }

link_summary() {
  local msg="links: ${LINKS_OK} ok, ${LINKS_ADDED} created, ${LINKS_DRIFT} drifted, ${LINKS_ABSENT} skipped (not in repo)"
  if (( LINKS_DRIFT > 0 )); then warn "$msg"; else success "$msg"; fi
  $VERBOSE || (( LINKS_OK == 0 )) || info "re-run with --verbose to list the ${LINKS_OK} already-correct links"
}

# Pick a .bak name that isn't taken. The old code always used "$dest.bak", so a
# second run would silently destroy the backup the first run had just made.
backup_path() {
  local dest="$1" n=1 candidate="${1}.bak"
  while [ -e "$candidate" ]; do candidate="${dest}.bak.${n}"; n=$((n + 1)); done
  printf '%s' "$candidate"
}

create_symlink() {
  local src="$1"
  local dest="$2"

  # Never link to a path that isn't in the repo. Without this guard the script
  # happily creates dangling links (this is how ~/.claude/AGENTS.md, plugin.json,
  # hooks/ et al. came to point at nothing). Skipping rather than deleting the
  # call site means re-adding the file to the repo revives the link with no edit.
  if [ ! -e "$src" ]; then
    LINKS_ABSENT=$((LINKS_ABSENT + 1))
    $VERBOSE && info "not in repo, skipped: ${src#"$DOTFILES_DIR"/}"
    return 0
  fi

  local link_target=""
  [ -L "$dest" ] && link_target="$(readlink "$dest")"

  # Already correct — the overwhelmingly common case on a set-up machine.
  if [ "$link_target" = "$src" ]; then
    LINKS_OK=$((LINKS_OK + 1))
    $VERBOSE && success "ok: $dest"
    return 0
  fi

  # Nothing there, or a dangling link. Safe in every mode — there is no content
  # to lose, so even --sync and --check-less runs can create it outright.
  if [ ! -e "$dest" ]; then
    LINKS_DRIFT=$((LINKS_DRIFT + 1))
    if $CHECK_ONLY; then
      warn "missing: $dest -> $src"
      return 0
    fi
    [ -n "$link_target" ] && rm "$dest"   # dangling link
    ln -s "$src" "$dest"
    success "linked: $dest -> $src"
    LINKS_ADDED=$((LINKS_ADDED + 1))
    LINKS_DRIFT=$((LINKS_DRIFT - 1))
    return 0
  fi

  # Something real occupies the destination: a live file/dir, or a link pointing
  # elsewhere. This is the only branch that can destroy local state, so --check
  # and --sync report it and stop. Only a full install takes the destination over.
  LINKS_DRIFT=$((LINKS_DRIFT + 1))
  if $CHECK_ONLY || $SYNC_ONLY; then
    if [ -n "$link_target" ]; then
      warn "drift: $dest -> $link_target (repo wants $src)"
    else
      warn "drift: $dest is a real file/dir, not a link to $src"
    fi
    warn "       left alone — run ./install.sh to replace it (backs up first)"
    return 0
  fi

  if [ -n "$link_target" ]; then
    # A link has no content of its own, so there is nothing to back up.
    warn "repointing: $dest -> $link_target  =>  $src"
    ln -sfn "$src" "$dest"   # -n so a link to a DIR is replaced, not written into
  elif diff -rq "$src" "$dest" >/dev/null 2>&1; then
    # Byte-identical to the repo copy — a .bak here is pure noise.
    info "identical to repo, replacing without backup: $dest"
    rm -rf "$dest"
    ln -s "$src" "$dest"
  else
    local bak; bak="$(backup_path "$dest")"
    warn "existing $dest differs from repo — backing up to $bak"
    mv "$dest" "$bak"
    ln -s "$src" "$dest"
  fi
  success "linked: $dest -> $src"
  LINKS_ADDED=$((LINKS_ADDED + 1))
  LINKS_DRIFT=$((LINKS_DRIFT - 1))
}

# Link each entry of a repo directory rather than the directory itself, for
# destinations something else also writes into: a whole-directory link would
# swallow what `npx skills` and Omarchy put in ~/.claude/skills.
link_dir_contents() {
  local src_dir="$1" dest_dir="$2" entry

  # Convert a legacy whole-directory link left by an earlier run.
  if [ -L "$dest_dir" ]; then
    if $CHECK_ONLY; then
      warn "drift: $dest_dir is a directory symlink (want per-entry links)"
    else
      warn "replacing directory symlink $dest_dir with per-entry links"
      rm "$dest_dir"
    fi
  fi
  ensure_dir "$dest_dir"
  $CHECK_ONLY && [ ! -d "$dest_dir" ] && return 0

  for entry in "$src_dir"/*; do
    [ -e "$entry" ] || continue     # unmatched glob when the repo dir is empty
    local dest="$dest_dir/$(basename "$entry")"
    # npx writes relative links that resolve to the same repo dir; exact-target
    # matching in create_symlink would report each of them as drift.
    local resolved; resolved="$(realpath "$dest" 2>/dev/null || true)"
    if [ -L "$dest" ] && [ -n "$resolved" ] && [ "$resolved" = "$(realpath "$entry")" ]; then
      LINKS_OK=$((LINKS_OK + 1))
      $VERBOSE && success "ok: $dest"
      continue
    fi
    create_symlink "$entry" "$dest"
  done

  # Dangling links: a skill deleted from the repo, or a link into an old path.
  # Only links into this repo or .agents — a dangling Omarchy link may just be
  # mid-reinstall. Real dirs and live links are never touched.
  for entry in "$dest_dir"/*; do
    [ -L "$entry" ] && [ ! -e "$entry" ] || continue
    case "$(readlink "$entry")" in
      *"$DOTFILES_DIR"*|*/.agents/skills/*) ;;
      *) continue ;;
    esac
    if $CHECK_ONLY; then
      warn "dangling: $entry"
    else
      rm "$entry"
      info "removed dangling link: $entry"
    fi
  done
}

step_symlinks() {
  if $CHECK_ONLY; then
    info "Auditing symlinks (no changes)..."
  elif $SYNC_ONLY; then
    info "Syncing symlinks (add-only)..."
  else
    info "Creating symlinks..."
  fi
  create_symlink "$DOTFILES_DIR/.zshrc"      "$HOME/.zshrc"
  create_symlink "$DOTFILES_DIR/.zshenv"     "$HOME/.zshenv"
  create_symlink "$DOTFILES_DIR/.gitconfig"  "$HOME/.gitconfig"
  create_symlink "$DOTFILES_DIR/.zprofile"   "$HOME/.zprofile"
  create_symlink "$DOTFILES_DIR/.tmux.conf"  "$HOME/.tmux.conf"
  # .hushlogin only suppresses the macOS login banner — inert clutter elsewhere.
  $IS_MACOS && create_symlink "$DOTFILES_DIR/.hushlogin" "$HOME/.hushlogin"

  # .gitconfig-work: work commit identity, pulled in by .gitconfig's includeIf for
  # repos under ~/Code/presentation/. Gitignored because this repo is public — and a
  # missing include is silently ignored by git, so an unseeded machine would quietly
  # sign work commits with the personal email. Seed it here and warn until it's real.
  if [ ! -f "$DOTFILES_DIR/.gitconfig-work" ]; then
    $CHECK_ONLY || cp "$DOTFILES_DIR/.gitconfig-work.example" "$DOTFILES_DIR/.gitconfig-work"
    warn "Created .gitconfig-work from example — set your work email in it"
  elif grep -q "you@example.com" "$DOTFILES_DIR/.gitconfig-work"; then
    warn ".gitconfig-work still has the placeholder email — work commits will be wrong"
  else
    success ".gitconfig-work already set (work identity preserved)"
  fi

  # The work root is written twice: WORK_ROOT in .claude/scripts/is-work-repo (drives the
  # T_WORK prompt switch and the Claude workflow) and .gitconfig's includeIf (drives the
  # work commit identity). Moving one and not the other fails silently in BOTH directions — the prompt just looks
  # personal, and work commits go out under the personal email. Nothing else checks
  # this: step_check_leftovers only finds dangling symlinks, and git ignores a
  # missing include without a word. So assert it here.
  # sed -n, not grep|sed: under `set -euo pipefail` (:2) a grep that matches nothing
  # fails the pipeline and aborts the whole install. `sed -n ... p` always exits 0.
  work_root=$(sed -n 's|^WORK_ROOT="\(.*\)"$|\1|p' "$DOTFILES_DIR/.claude/scripts/is-work-repo")
  work_root="${work_root#\$HOME/}"
  work_root="${work_root#"$HOME"/}"
  work_root="${work_root%/}"
  if [ -z "$work_root" ]; then
    warn "Could not read WORK_ROOT from .claude/scripts/is-work-repo — the work/personal switch may be gone"
  elif grep -qF "gitdir/i:~/$work_root/" "$DOTFILES_DIR/.gitconfig"; then
    success "work root agrees in is-work-repo and .gitconfig (~/$work_root)"
  else
    warn "work root mismatch: is-work-repo says ~/$work_root, .gitconfig's includeIf does not — work commits or the prompt will be wrong"
  fi
  work_orgs=$(sed -n 's|^WORK_ORGS=(\(.*\))$|\1|p' "$DOTFILES_DIR/.claude/scripts/is-work-repo")
  [ -z "$work_orgs" ] && warn "Could not read WORK_ORGS from .claude/scripts/is-work-repo — work orgs go unchecked against .gitconfig"
  for org in $work_orgs $(echo "$work_orgs" | tr '[:upper:]' '[:lower:]'); do
    for prefix in "git@github.com:" "https://github.com/"; do
      if ! grep -qF "hasconfig:remote.*.url:$prefix$org/**" "$DOTFILES_DIR/.gitconfig"; then
        warn "work org $org ($prefix) is in is-work-repo but not .gitconfig's includeIf — its commits would use the personal email"
      fi
    done
  done

  # macOS resolves ~/code to ~/Code, so a second spelling gives one directory two path
  # strings and tools load modules twice. `[ -d ~/Code ]` passes either way; ls shows the real case.
  if ls "$HOME" | grep -qx Code; then
    success "~/Code is spelled Code"
  else
    warn "no ~/Code with that exact case — scripts and docs assume it; run scripts/rename-code-dir.sh"
  fi
  if git -C "$REPO_DIR" grep -qIE '(~|\$HOME|\$\{HOME\})/code/'; then
    warn "t-configs spells the code dir lowercase — use ~/Code/ in: $(git -C "$REPO_DIR" grep -lIE '(~|\$HOME|\$\{HOME\})/code/' | paste -sd ' ' -)"
  fi

  ensure_dir "$HOME/.config"
  # Omarchy seeds starship.toml from /etc/skel once and never rewrites it (its
  # upgrade path is hash-gated, so a symlink is skipped), unlike the nvim config
  # below. So the repo can own the prompt on every machine.
  create_symlink "$DOTFILES_DIR/.config/starship.toml" "$HOME/.config/starship.toml"
  if $IS_OMARCHY; then
    # omarchy-nvim-refresh replaces this whole directory, so do not link the
    # repo over it. LazyVim imports every file in lua/plugins, which makes one
    # file a safe overlay. A refresh drops the link; --sync puts it back.
    info "Omarchy owns ~/.config/nvim — overlaying personal specs only"
    ensure_dir "$HOME/.config/nvim/lua/plugins"
    create_symlink "$DOTFILES_DIR/.config/nvim/lua/plugins/personal.lua" \
                   "$HOME/.config/nvim/lua/plugins/personal.lua"
  else
    create_symlink "$DOTFILES_DIR/.config/nvim" "$HOME/.config/nvim"
  fi

  # Herdr edits config.toml in place rather than replacing it, so the repo can own the
  # whole file. Do not copy the settings.json seed-once dance here, and do not link the
  # rest of ~/.config/herdr — the sockets, logs and session.json beside it are machine state.
  ensure_dir "$HOME/.config/herdr"
  create_symlink "$DOTFILES_DIR/.config/herdr/config.toml" "$HOME/.config/herdr/config.toml"

  # mise writes `mise use -g` through the link rather than replacing it, so the repo can
  # own the whole global config, same as herdr.
  ensure_dir "$HOME/.config/mise"
  create_symlink "$DOTFILES_DIR/.config/mise/config.toml" "$HOME/.config/mise/config.toml"

  # ── Shared editor config (VS Code and Cursor) ───────────────────────────────
  # Both editors share the same settings.json, keybindings.json, and snippets/.
  # Editor-specific keys in settings.json are ignored by the other editor.
  link_editor_config() {
    local name="$1" user_dir="$2" cmd="$3"
    # Only link when the editor is installed or its User dir exists —
    # otherwise this conjures an empty User dir on every box.
    if command -v "$cmd" &>/dev/null || [ -d "$user_dir" ]; then
      ensure_dir "$user_dir"
      create_symlink "$DOTFILES_DIR/.config/editors/settings.json"    "$user_dir/settings.json"
      create_symlink "$DOTFILES_DIR/.config/editors/keybindings.json" "$user_dir/keybindings.json"
      create_symlink "$DOTFILES_DIR/.config/editors/snippets"         "$user_dir/snippets"
    else
      info "$name not installed — skipping editor settings link"
    fi
  }

  if $IS_MACOS; then
    link_editor_config "VS Code" "$HOME/Library/Application Support/Code/User" "code"
    link_editor_config "Cursor"  "$HOME/Library/Application Support/Cursor/User" "cursor"
  else
    link_editor_config "VS Code" "$HOME/.config/Code/User" "code"
    link_editor_config "Cursor"  "$HOME/.config/Cursor/User" "cursor"
  fi

  # ── Clean up dangling ~/.cursor/ symlinks ────────────────────────────────────
  # Cursor natively reads ~/.agents/skills and ~/.claude/skills, so ~/.cursor/skills
  # is not needed. Remove dangling symlinks that point into ~/t-configs (stale
  # ~/.cursor/skills and ~/.cursor/mcp.json from earlier experiments). Never touch
  # real files or links that point elsewhere.
  if [ -d "$HOME/.cursor" ]; then
    for entry in "$HOME/.cursor/skills" "$HOME/.cursor/mcp.json"; do
      if [ -L "$entry" ] && [ ! -e "$entry" ]; then
        # Dangling link — only remove if it points into this repo
        local target; target="$(readlink "$entry")"
        case "$target" in
          *"$DOTFILES_DIR"*|*t-configs*)
            if $CHECK_ONLY; then
              warn "dangling: $entry -> $target"
              LINKS_DRIFT=$((LINKS_DRIFT + 1))
            else
              rm "$entry"
              info "removed dangling repo link: $entry"
            fi
            ;;
        esac
      fi
    done
  fi

  # ── Omarchy / Hyprland / terminals (desktop-only) ──────────────────────
  if $IS_OMARCHY; then
    for f in bindings.lua input.lua looknfeel.lua autostart.lua hyprland.lua \
             xdph.conf hyprsunset.conf .luarc.json; do
      create_symlink "$DOTFILES_DIR/.config/hypr/$f" "$HOME/.config/hypr/$f"
    done
    # monitors.lua is real hardware per machine (desktop vs laptop displays), so
    # it is never symlinked — only seeded once from a template, same idea as
    # .gitconfig-work above.
    if [ ! -f "$HOME/.config/hypr/monitors.lua" ]; then
      ensure_dir "$HOME/.config/hypr"
      $CHECK_ONLY || cp "$DOTFILES_DIR/.config/hypr/monitors.lua.example" "$HOME/.config/hypr/monitors.lua"
      warn "Created hypr/monitors.lua from example — edit it for this machine's displays"
    fi

    create_symlink "$DOTFILES_DIR/.config/omarchy/shell.json" "$HOME/.config/omarchy/shell.json"
    for d in bar branding defaults extensions hooks themes themed; do
      create_symlink "$DOTFILES_DIR/.config/omarchy/$d" "$HOME/.config/omarchy/$d"
    done
    # omarchy/plugins is deliberately NOT tracked here: `omarchy plugin clone`
    # checks out each plugin as its own git repo, so copying them in would nest
    # git repos inside this one. Re-clone them instead: `omarchy plugin clone
    # hzerrad.bottleneck` and `git clone git@github.com:tseitz/omarchy-mouse-settings.git
    # ~/.config/omarchy/plugins/io.github.tseitz.mouse-settings`.

    create_symlink "$DOTFILES_DIR/.config/alacritty" "$HOME/.config/alacritty"
    create_symlink "$DOTFILES_DIR/.config/foot"      "$HOME/.config/foot"
    create_symlink "$DOTFILES_DIR/.config/kitty"     "$HOME/.config/kitty"
    create_symlink "$DOTFILES_DIR/.config/ghostty"   "$HOME/.config/ghostty"
  fi

  # ── Claude Code (.claude is the first-class citizen) ──────────────────
  ensure_dir "$HOME/.claude"

  # Directories (symlink entire dirs)
  # .agents is linked whole: the npx CLI rewrites its lock file atomically, which
  # would replace a per-file link with a real file.
  create_symlink "$DOTFILES_DIR/.agents"          "$HOME/.agents"
  link_dir_contents "$DOTFILES_DIR/.agents/skills" "$HOME/.claude/skills"
  if is_work_machine; then
    local personal_link
    for personal_link in "$HOME/.claude/skills"/*; do
      [[ "$(readlink "$personal_link" || true)" == "$DOTFILES_DIR/.agents/skills-personal/"* ]] || continue
      if $CHECK_ONLY; then
        warn "personal skill linked on a work machine: $personal_link"
      else
        rm "$personal_link"
        info "removed personal skill link: $personal_link"
      fi
    done
  else
    link_dir_contents "$DOTFILES_DIR/.agents/skills-personal" "$HOME/.claude/skills"
  fi
  # Gitignored work skills survive a pull in the old dir, where nothing links them.
  if [ -d "$DOTFILES_DIR/.claude/skills" ] && [ -n "$(ls -A "$DOTFILES_DIR/.claude/skills")" ]; then
    warn "skills left in dotfiles/.claude/skills, invisible to Claude — move them to dotfiles/.agents/skills/:"
    ls -A "$DOTFILES_DIR/.claude/skills" | sed 's/^/         /'
  fi
  create_symlink "$DOTFILES_DIR/.claude/rules"    "$HOME/.claude/rules"
  create_symlink "$DOTFILES_DIR/.claude/agents"   "$HOME/.claude/agents"
  create_symlink "$DOTFILES_DIR/.claude/commands" "$HOME/.claude/commands"
  create_symlink "$DOTFILES_DIR/.claude/scripts"  "$HOME/.claude/scripts"
  create_symlink "$DOTFILES_DIR/.claude/output-styles" "$HOME/.claude/output-styles"

  # settings.json is SEEDED from settings.base.json once, then OWNED by this
  # machine — it is never symlinked and never synced back to the repo. The base
  # is a hand-curated, sanitized template; each machine extends it freely
  # (Claude Code's atomic writes, /config edits, plugin toggles, effort level).
  # Account-specific overrides go in settings.local.json (see below). To evolve
  # the shared baseline, edit settings.base.json deliberately.
  if [ -f "$HOME/.claude/settings.json" ] && [ ! -L "$HOME/.claude/settings.json" ]; then
    # Backfill only keys this machine has no entry for. Claude Code writes this
    # file on first launch, so the seed below never runs on a machine set up
    # while using Claude Code, and the base would otherwise never arrive.
    info "settings.json already exists (machine-owned, backfilling absent keys)"
    $CHECK_ONLY || node "$DOTFILES_DIR/.claude/scripts/settings-drift.js" --seed || true
  elif $CHECK_ONLY; then
    warn "missing: $HOME/.claude/settings.json (would seed from settings.base.json)"
  else
    [ -L "$HOME/.claude/settings.json" ] && warn "Replacing settings.json symlink with a copy (symlinks break Claude Code atomic writes)" && rm "$HOME/.claude/settings.json"
    merge_settings > "$HOME/.claude/settings.json"
    success "settings.json seeded from settings.base.json + $(basename "$(role_overlay)") (now machine-owned)"
  fi
  # CLAUDE.md IS symlinked (unlike settings.json). Claude Code edits it in place,
  # so a symlink is safe — and it means "update my global instructions" edits land
  # in the repo automatically. Machine-specific config belongs in settings.local.json.
  create_symlink "$DOTFILES_DIR/.claude/CLAUDE.md"              "$HOME/.claude/CLAUDE.md"
  create_symlink "$DOTFILES_DIR/.claude/AGENTS.md"              "$HOME/.claude/AGENTS.md"
  create_symlink "$DOTFILES_DIR/.claude/README.md"              "$HOME/.claude/README.md"
  create_symlink "$DOTFILES_DIR/.claude/plugin.json"            "$HOME/.claude/plugin.json"
  create_symlink "$DOTFILES_DIR/.claude/marketplace.json"       "$HOME/.claude/marketplace.json"
  create_symlink "$DOTFILES_DIR/.claude/statusline-command.sh"  "$HOME/.claude/statusline-command.sh"
  create_symlink "$DOTFILES_DIR/.claude/the-security-guide.md"  "$HOME/.claude/the-security-guide.md"
  create_symlink "$DOTFILES_DIR/.claude/PLUGIN_SCHEMA_NOTES.md" "$HOME/.claude/PLUGIN_SCHEMA_NOTES.md"

  # installed_plugins.json is Claude Code's own runtime state — absolute install
  # paths, resolved versions, git SHAs — so the repo neither tracks nor seeds it.
  # Copying one machine's copy onto another wrote paths that were true somewhere
  # else. The wanted list lives in enabledPlugins instead; step 9 installs from
  # that and Claude Code rebuilds this file itself.
  ensure_dir "$HOME/.claude/plugins"
  if [ -L "$HOME/.claude/plugins/installed_plugins.json" ]; then
    warn "installed_plugins.json is a symlink (legacy) — Claude Code needs a real file"
    $CHECK_ONLY || rm "$HOME/.claude/plugins/installed_plugins.json"
  fi

  # settings.local.json: create from example if it doesn't exist (account-specific overrides)
  if [ ! -f "$HOME/.claude/settings.local.json" ]; then
    if [ -f "$DOTFILES_DIR/.claude/settings.local.json.example" ]; then
      $CHECK_ONLY || cp "$DOTFILES_DIR/.claude/settings.local.json.example" "$HOME/.claude/settings.local.json"
      success "Created settings.local.json from example (edit for your account preferences)"
    fi
  else
    success "settings.local.json already exists (account-specific overrides preserved)"
  fi

  # Printed here, not at the end of the script: run_step executes each step in a
  # subshell, so the counters never make it back to the parent.
  link_summary
}

# ------------------------------------------
# Read-only drift checks (--check only)
# ------------------------------------------
step_check_packages() {
  if $IS_ARCH; then
    [ -f "$REPO_DIR/Pacfile" ] || { warn "no Pacfile found"; return 0; }
    info "Checking Pacfile against installed packages..."
    local missing=() pkg
    while IFS= read -r pkg; do
      # -T prints the arg back when nothing PROVIDES it, so virtual packages and
      # renamed providers (e.g. mise-bin for mise) count as satisfied.
      pacman -T "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
    done < <(pacfile_packages)
    if (( ${#missing[@]} == 0 )); then
      success "Pacfile satisfied — nothing missing"
    else
      warn "packages missing (install with: sudo pacman -S --needed ${missing[*]}):"
      for pkg in "${missing[@]}"; do warn "  $pkg"; done
    fi
    return 0
  fi
  if ! command -v brew &>/dev/null; then warn "brew not installed on this machine"; return 0; fi
  local brewfile="$REPO_DIR/Brewfile"
  if [[ "$OSTYPE" == linux* ]] && [ -f "$REPO_DIR/Brewfile.wsl" ]; then brewfile="$REPO_DIR/Brewfile.wsl"; fi
  [ -f "$brewfile" ] || { warn "no Brewfile found"; return 0; }
  info "Checking $(basename "$brewfile")..."
  # No auto-update: this runs in the background at session start and would lock out a concurrent brewup.
  if HOMEBREW_NO_AUTO_UPDATE=1 brew bundle check --file="$brewfile" >/dev/null 2>&1; then
    success "Brewfile satisfied — nothing missing"
  else
    warn "Homebrew packages missing (install with: brew bundle --file=$brewfile):"
    HOMEBREW_NO_AUTO_UPDATE=1 brew bundle check --file="$brewfile" --verbose 2>&1 | sed -n 's/^→ /  /p' | while IFS= read -r line; do warn "$line"; done
  fi
}

# The repo manifest is the wanted list; ~/.claude is what Claude Code actually has.
# Drift goes both ways: plugins added on the other machine, and plugins installed
# here that were never written back to the repo.
step_check_claude_plugins() {
  local local_manifest="$HOME/.claude/plugins/installed_plugins.json"
  [ -f "$local_manifest" ] || { warn "no local plugin manifest yet"; return 0; }
  command -v python3 &>/dev/null || { warn "python3 not found — skipping plugin diff"; return 0; }
  if is_work_machine; then
    info "Checking Claude plugins against the base + work overlay..."
  else
    info "Checking Claude plugins against the base + personal overlay..."
  fi
  local files=("$DOTFILES_DIR/.claude/settings.base.json")
  files+=("$(role_overlay)")
  python3 - "$local_manifest" "${files[@]}" <<'PY'
import json, sys

manifest, settings_files = sys.argv[1], sys.argv[2:]

toggles = {}
for path in settings_files:
    try:
        with open(path) as fh:
            toggles.update(json.load(fh).get("enabledPlugins", {}))
    except FileNotFoundError:
        pass

try:
    with open(manifest) as fh:
        installed = set(json.load(fh).get("plugins", {}))
except Exception as exc:
    print(f"[warn] could not read {manifest}: {exc}")
    sys.exit(0)

wanted = {name for name, on in toggles.items() if on}
# Installed-but-`false` is a deliberate "tried it, don't want it", not drift.
# Reporting it every run is how a check earns being ignored. Only a plugin the
# baseline has never heard of is worth a word.
unknown = installed - set(toggles)
absent = sorted(wanted - installed)

if not absent and not unknown:
    print("[ok]   Claude plugins match the wanted list")
for p in absent:
    print(f"[warn] wanted but NOT installed here: {p}")
for p in sorted(unknown):
    print(f"[warn] installed here but absent from the baseline: {p}")
PY
}

# Dangling links this script used to create, plus any .bak it left behind.
step_check_leftovers() {
  info "Scanning for dangling links and stale backups..."
  local found=0 p
  for dir in "$HOME" "$HOME/.claude" "$HOME/.claude/plugins" "$HOME/.config"; do
    [ -d "$dir" ] || continue
    while IFS= read -r p; do
      warn "dangling link: $p -> $(readlink "$p")"
      found=$((found + 1))
    done < <(find "$dir" -maxdepth 1 -type l ! -exec test -e {} \; -print 2>/dev/null)
    while IFS= read -r p; do
      warn "stale backup:  $p"
      found=$((found + 1))
    done < <(find "$dir" -maxdepth 1 -name '*.bak*' -print 2>/dev/null)
  done
  (( found == 0 )) && success "no dangling links or stale backups" || warn "$found leftover(s) — safe to delete once you've checked them"
  return 0
}

step_check_worktrees() {
  info "Checking for finished or misplaced git worktrees..."
  node "$DOTFILES_DIR/.claude/scripts/worktree-prune.js" --check || warn "worktree check failed"
}

# ------------------------------------------
# 7. Make zsh the login shell
# ------------------------------------------
step_login_shell() {
  local target; target="$(command -v zsh || true)"
  [ -n "$target" ] || { warn "zsh not installed — skipping login shell"; return 0; }

  local current
  if $IS_MACOS; then
    current="$(dscl . -read "/Users/$USER" UserShell | awk '{print $2}')"
  else
    current="$(getent passwd "$USER" | cut -d: -f7)"
  fi
  # Any zsh counts: macOS ships /bin/zsh while PATH finds Homebrew's, and
  # switching would add it to /etc/shells via sudo for no gain.
  if [ "${current##*/}" = "zsh" ]; then
    success "login shell is already $current"
    return 0
  fi

  # chsh refuses a shell that is not listed here.
  if ! grep -qxF "$target" /etc/shells; then
    info "adding $target to /etc/shells (needs sudo)"
    echo "$target" | sudo tee -a /etc/shells >/dev/null
  fi

  info "changing login shell: $current -> $target"
  # chsh authenticates the calling user through PAM, which fails with
  # "Authentication token manipulation error" on accounts with no usable
  # password. Running it as root skips that path.
  if chsh -s "$target" 2>/dev/null; then
    success "login shell set to $target"
  elif sudo chsh -s "$target" "$USER"; then
    success "login shell set to $target (via sudo)"
  else
    error "could not change the login shell; set it manually with: chsh -s $target"
    return 1
  fi
  warn "log out and back in for the new shell to take effect"
}

# ------------------------------------------
# 8. Set up private env vars
# ------------------------------------------
step_env_vars() {
  ENV_VARS_FILE="$DOTFILES_DIR/.zshrc-env-vars"
  ENV_VARS_EXAMPLE="$DOTFILES_DIR/.zshrc-env-vars.example"

  if [ -f "$ENV_VARS_FILE" ]; then
    success "Private env vars file already exists"
  else
    if [ -f "$ENV_VARS_EXAMPLE" ]; then
      cp "$ENV_VARS_EXAMPLE" "$ENV_VARS_FILE"
      success "Created .zshrc-env-vars from example template"
      warn "Remember to fill in your private values in: $ENV_VARS_FILE"
    else
      touch "$ENV_VARS_FILE"
      success "Created empty .zshrc-env-vars"
      warn "Add your private environment variables to: $ENV_VARS_FILE"
    fi
  fi

  # Load env vars so subsequent steps can use them
  if [ -f "$ENV_VARS_FILE" ]; then
    set +u
    source "$ENV_VARS_FILE"
    set -u
  fi
}

# ------------------------------------------
# 9. Install Claude Code plugins
# ------------------------------------------
step_claude_plugins() {
  if ! command -v claude &>/dev/null; then
    warn "claude CLI not in PATH — skipping plugin install (re-run after adding Claude to PATH)"
    return 0
  fi
  local wanted; wanted="$(wanted_plugins)"
  if [ -z "$wanted" ]; then
    warn "no plugins marked true in enabledPlugins — nothing to install"
    return 0
  fi
  if is_work_machine; then
    info "Installing Claude plugins (base + work overlay)..."
  else
    info "Installing Claude plugins (base + personal overlay — pass --work for the work set)..."
  fi
  # presentation-skills is a `directory` source under ~/Code: it and its plugins fail
  # here until that repo is cloned.
  if node "$DOTFILES_DIR/.claude/scripts/sync-plugins.js"; then
    success "Claude marketplaces and plugins in sync"
  else
    warn "some Claude marketplaces or plugins failed — see [fail] lines above"
  fi
  node "$DOTFILES_DIR/.claude/scripts/pin-test-browser.js" \
    || warn "could not pin browser MCP plugins to Chrome for Testing"
}

# ------------------------------------------
# 10. Install editor extensions (VS Code and Cursor)
# ------------------------------------------
step_editor_extensions() {
  # Skip if neither editor is installed
  if ! command -v code &>/dev/null && ! command -v cursor &>/dev/null; then
    info "Neither VS Code nor Cursor installed — skipping extension sync"
    return 0
  fi
  if $CHECK_ONLY; then
    "$REPO_DIR/scripts/sync-editor-extensions.sh" --check
  else
    "$REPO_DIR/scripts/sync-editor-extensions.sh"
  fi
}

# ------------------------------------------
# 11. Set up machine-specific local overrides
# ------------------------------------------
step_local_overrides() {
  LOCAL_FILE="$DOTFILES_DIR/.zshrc-local"
  LOCAL_EXAMPLE="$DOTFILES_DIR/.zshrc-local.example"

  if [ -f "$LOCAL_FILE" ]; then
    success "Machine-specific overrides file already exists"
  else
    if [ -f "$LOCAL_EXAMPLE" ]; then
      cp "$LOCAL_EXAMPLE" "$LOCAL_FILE"
      success "Created .zshrc-local from example template"
      warn "Add machine-specific overrides in: $LOCAL_FILE"
    else
      touch "$LOCAL_FILE"
      success "Created empty .zshrc-local"
      warn "Add machine-specific overrides in: $LOCAL_FILE"
    fi
  fi
}

# ------------------------------------------
# 12. Default apps per file type (macOS)
# ------------------------------------------
step_default_apps() {
  $IS_MACOS || { success "not macOS — skipping default apps"; return 0; }
  command -v duti &>/dev/null || { warn "duti not installed — run step 2 first"; return 1; }
  duti "$REPO_DIR/Dutifile"
  success "default apps applied from Dutifile"
}

# ------------------------------------------
# 13. Work LaunchAgents (macOS, work machine)
# ------------------------------------------
LAUNCH_JOBS=("review-prs|review-prs.js|300|--prune" "receive-reviews|receive-reviews.js|300|" "review-sla|review-sla.js|900|" "worktree-prune|worktree-prune.js|14400|--yes")

launch_plist_path() { echo "$HOME/Library/LaunchAgents/dev.tseitz.$1.plist"; }

# launchd doesn't expand ~ or $HOME, so every path here is absolute.
launch_plist_content() {
  local job="$1" script="$2" interval="$3" args="$4" arg extra=""
  for arg in $args; do extra+="    <string>$arg</string>"$'\n'; done
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.tseitz.$job</string>
  <key>ProgramArguments</key>
  <array>
    <string>$HOME/.claude/scripts/launchd-run.sh</string>
    <string>$job</string>
    <string>$HOME/.claude/scripts/$script</string>
${extra}  </array>
  <key>StartInterval</key>
  <integer>$interval</integer>
  <key>RunAtLoad</key>
  <false/>
  <key>StandardOutPath</key>
  <string>$HOME/Library/Logs/$job.launchd.log</string>
  <key>StandardErrorPath</key>
  <string>$HOME/Library/Logs/$job.launchd.log</string>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
EOF
}

# launchd skips interval runs while asleep, so a job is only stale if it missed runs since the last wake.
launch_agent_stale_since() {
  local last_ok wake
  last_ok="$(stat -f %m "$1")"
  wake="$(sysctl -n kern.waketime 2>/dev/null | sed -nE 's/.*sec = ([0-9]+),.*/\1/p')"
  echo $(( ${wake:-0} > last_ok ? wake : last_ok ))
}

check_launch_agent() {
  local job="$1" script="$2" interval="$3" args="$4"
  local plist target="gui/$(id -u)/dev.tseitz.$1" ok="$HOME/.local/state/$1.ok" problems=0
  plist="$(launch_plist_path "$job")"
  if [ ! -f "$plist" ]; then
    warn "LaunchAgent $job: plist missing ($plist) — run ./install.sh step 13"
    return 0
  fi
  if [ "$(cat "$plist")" != "$(launch_plist_content "$job" "$script" "$interval" "$args")" ]; then
    warn "LaunchAgent $job: plist stale — run ./install.sh step 13"; problems=$((problems + 1))
  fi
  local printed last
  if ! printed="$(launchctl print "$target" 2>/dev/null)"; then
    warn "LaunchAgent $job: not loaded"; problems=$((problems + 1))
  else
    last="$(awk -F'= ' '/last exit code/ {print $2; exit}' <<<"$printed")"
    if [[ -n "$last" && "$last" != "0" && "$last" != *"never exited"* ]]; then
      warn "LaunchAgent $job: last exit code $last — see ~/Library/Logs/$job.log"
      problems=$((problems + 1))
    fi
  fi
  if [ ! -f "$ok" ]; then
    warn "LaunchAgent $job: no successful run yet ($ok missing)"; problems=$((problems + 1))
  elif (( $(date +%s) - $(launch_agent_stale_since "$ok") > 2 * interval )); then
    warn "LaunchAgent $job: last success older than $((2 * interval / 60)) min — see ~/Library/Logs/$job.log"
    problems=$((problems + 1))
  fi
  (( problems == 0 )) && success "LaunchAgent $job: loaded and healthy"
  return 0
}

install_launch_agent() {
  local job="$1" script="$2" interval="$3" args="$4"
  local plist tmp domain="gui/$(id -u)"
  plist="$(launch_plist_path "$job")"
  tmp="$(mktemp)"
  launch_plist_content "$job" "$script" "$interval" "$args" >"$tmp"
  if [ -f "$plist" ] && cmp -s "$tmp" "$plist"; then
    rm -f "$tmp"
    if launchctl print "$domain/dev.tseitz.$job" &>/dev/null; then
      success "LaunchAgent $job unchanged"
    else
      launchctl bootstrap "$domain" "$plist"
      success "LaunchAgent $job unchanged — loaded"
    fi
    return 0
  fi
  mkdir -p "$(dirname "$plist")"
  mv "$tmp" "$plist"
  chmod 644 "$plist"
  launchctl bootout "$domain/dev.tseitz.$job" 2>/dev/null || true
  launchctl bootstrap "$domain" "$plist"
  success "LaunchAgent $job written and loaded"
}

step_launch_agents() {
  local entry job script interval args
  if ! $IS_MACOS || ! is_work_machine; then
    local found=0
    for entry in "${LAUNCH_JOBS[@]}"; do
      job="${entry%%|*}"
      if [ -f "$(launch_plist_path "$job")" ]; then
        warn "LaunchAgent $job present on a non-work machine: $(launch_plist_path "$job")"
        found=1
      fi
    done
    (( found == 0 )) && success "not a work machine — no LaunchAgents"
    return 0
  fi
  if $CHECK_ONLY; then
    info "Checking work LaunchAgents (no changes)..."
  else
    info "Installing work LaunchAgents..."
  fi
  for entry in "${LAUNCH_JOBS[@]}"; do
    IFS='|' read -r job script interval args <<<"$entry"
    if $CHECK_ONLY; then
      check_launch_agent "$job" "$script" "$interval" "$args"
    else
      install_launch_agent "$job" "$script" "$interval" "$args"
    fi
  done
}

# ------------------------------------------
# 14. Grok (personal machines only)
# ------------------------------------------
step_grok() {
  if is_work_machine; then
    if [ -d "$HOME/.grok" ] || command -v grok &>/dev/null; then
      warn "Grok is personal-only but is on this work machine — remove it and ~/.grok"
    else
      success "work machine — no Grok"
    fi
    return 0
  fi
  if [ ! -d "$HOME/.grok" ]; then
    info "Grok not installed — skipping its config"
    return 0
  fi
  if $CHECK_ONLY; then
    node "$DOTFILES_DIR/.claude/scripts/grok-config.js" --check || true
  else
    node "$DOTFILES_DIR/.claude/scripts/grok-config.js" --apply
  fi
}

# ------------------------------------------
# Run steps
# ------------------------------------------
# --links: symlinks only. step_symlinks prints its own summary.
if $LINKS_ONLY; then
  $DRY_RUN && { info "[dry-run] would run step_symlinks"; exit 0; }
  step_symlinks
  exit 0
fi

if $CHECK_ONLY; then
  info "Checking this machine against $REPO_DIR — nothing will be changed."
  if is_work_machine; then
    info "Machine role: WORK (settings.work.json applies)"
  else
    info "Machine role: personal (settings.personal.json applies) — run ./install.sh --work for the work plugin set"
  fi
  echo ""
  step_symlinks
  echo ""
  step_check_leftovers
  echo ""
  step_check_worktrees
  echo ""
  step_check_claude_plugins
  echo ""
  step_check_packages
  echo ""
  step_editor_extensions
  echo ""
  step_launch_agents
  echo ""
  step_grok
  echo ""
  # settings.json is machine-owned, so --check only reports; --sync-lists applies.
  node "$DOTFILES_DIR/.claude/scripts/settings-drift.js" --check || true
  echo ""
  if (( LINKS_DRIFT > 0 )); then
    info "Fix what's only missing:  ./install.sh --sync"
    info "Take over drifted paths:  ./install.sh   (backs up first)"
  fi
  exit 0
fi

if $IS_ARCH; then
  run_step "1. Install system packages (pacman)" step_packages
else
  run_step "1. Install Homebrew"             step_homebrew
  run_step "2. Install Homebrew packages"    step_packages
fi
run_step "3. Install oh-my-zsh"            step_ohmyzsh
run_step "4. Install oh-my-zsh plugins"    step_omz_plugins
run_step "5. Install mise runtimes"        step_mise
run_step "6. Create symlinks"              step_symlinks
run_step "7. Set zsh as the login shell"   step_login_shell
run_step "8. Set up private env vars"      step_env_vars
run_step "9. Install Claude Code plugins"  step_claude_plugins
run_step "10. Install editor extensions"   step_editor_extensions
run_step "11. Machine-local overrides"     step_local_overrides
run_step "12. Default apps per file type"  step_default_apps
run_step "13. Work LaunchAgents"           step_launch_agents
run_step "14. Grok config"                 step_grok

# ------------------------------------------
# Done!
# ------------------------------------------
echo ""
if (( ${#FAILED_STEPS[@]} )); then
  echo -e "${YELLOW}============================================${NC}"
  echo -e "${YELLOW} Setup finished with ${#FAILED_STEPS[@]} failed step(s):${NC}"
  for s in "${FAILED_STEPS[@]}"; do
    echo -e "${YELLOW}   • $s${NC}"
  done
  echo -e "${YELLOW}============================================${NC}"
else
  echo -e "${GREEN}============================================${NC}"
  echo -e "${GREEN} Setup complete!${NC}"
  echo -e "${GREEN}============================================${NC}"
fi
echo ""
echo "Next steps:"
echo "  1. Fill in your private env vars:"
echo "     $DOTFILES_DIR/.zshrc-env-vars"
echo "  2. Add machine-specific overrides (e.g. PATH tweaks):"
echo "     $DOTFILES_DIR/.zshrc-local"
echo "  3. Restart your terminal or run:"
echo "     source ~/.zshrc"
echo ""
