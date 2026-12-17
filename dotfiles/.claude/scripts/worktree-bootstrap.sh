#!/usr/bin/env bash
#
# worktree-bootstrap.sh — prepare a freshly-created git worktree for local dev.
#
# Git worktrees only carry TRACKED files, so gitignored local config (env vars,
# secrets) never comes across, and node_modules is empty. This script fixes both:
#   1. Copies gitignored env/config files from the MAIN worktree into this one.
#   2. Installs dependencies with the repo's package manager (via mise if present). Trusted
#      runs also `bundle check || bundle install` when there's a Gemfile.
#
# Idempotent: only copies files that are missing here, safe to re-run. It replaces
# the generic `npm install` step in superpowers:using-git-worktrees.
#
# Usage:
#   ~/.claude/scripts/worktree-bootstrap.sh                 # from inside a new worktree
#   ~/.claude/scripts/worktree-bootstrap.sh --skip-install  # copy env files only
#   ~/.claude/scripts/worktree-bootstrap.sh --untrusted     # someone else's unread code: no install-time code runs, no mise trust
#   ~/.claude/scripts/worktree-bootstrap.sh --deps-only     # main clone after a branch switch: mise trust + install only
#   ~/.claude/scripts/worktree-bootstrap.sh --log <file>    # all output to <file>
#
# --untrusted is review-prs.js's whole safety envelope: loosen it and PR code runs at install.
#
# CREATING the worktree (worktrees need explicit approval first, except ones my scripts make —
# see rules/common/development-workflow.md; layout in the worktree skill):
#
#   Location is always <clone>.worktrees/<branch-slug>, a folder beside the clone, not inside
#   the repo. Do not improvise one from `git worktree list`, from external tooling
#   paths, or from the skill's ~/.config/superpowers fallback.
#
#   Inside Herdr, `herdr worktree create --branch <name> --path <that path>` makes it
#   and opens it as its own workspace.
#
# A dev server hitting EMFILE/ENFILE means a big untracked tree under the repo (e.g. a stray
# in-repo .pnpm-store) — delete it. Don't reach for CHOKIDAR/WATCHPACK polling: ~4-5 cores idle.
#
set -euo pipefail
shopt -s nullglob

skip_install=false
untrusted=false
deps_only=false
log=""
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-install) skip_install=true ;;
    --untrusted) untrusted=true ;;
    --deps-only) deps_only=true ;;
    --log) log="${2:?--log needs a path}"; shift ;;
    *) echo "✗ Unknown flag: $1" >&2; exit 2 ;;
  esac
  shift
done

if [ "$deps_only" = true ] && [ "$untrusted" = true ]; then
  echo "✗ --deps-only and --untrusted don't combine: --untrusted is for fresh review worktrees only." >&2
  exit 2
fi

[ -n "$log" ] && exec >"$log" 2>&1

# The worktree we're in, and the main worktree (first entry of `worktree list`,
# which is the canonical source of the gitignored files we need to copy).
here="$(git rev-parse --show-toplevel)"
main="$(git worktree list --porcelain | awk '/^worktree /{print $2; exit}')"

if [ "$here" = "$main" ] && [ "$deps_only" = false ]; then
  echo "✗ This is the main worktree ($main)." >&2
  echo "  Run this from inside a newly-created worktree, or pass --deps-only." >&2
  exit 1
fi

echo "Main worktree: $main"
echo "This worktree: $here"
echo

# ── 1. Copy gitignored env/config files ─────────────────────────────────────
# Only root-level env-shaped files, only if gitignored in main (so we never
# shadow a tracked file), only if absent here (never clobber).
tool_keys() {
  awk '
    FNR == 1 { intools = 0 }
    /^[ \t]*#/ { next }
    /^[ \t]*\[/ {
      intools = ($0 ~ /^[ \t]*\[tools\][ \t]*$/)
      if ($0 ~ /^[ \t]*\[tools\./) { k = $0; sub(/^[ \t]*\[tools\./, "", k); sub(/\].*/, "", k); print k }
      next
    }
    intools && /=/ { k = $0; sub(/=.*/, "", k); print k }
  ' "$@" | tr -d " \t\"'" | sed 's/^[a-z]*://' | sort -u
}

copied=()
seen=" "
if [ "$deps_only" = false ]; then
  cd "$main"
  for src in .env .env.* .envrc mise.local.toml .mise.local.toml *.local.toml; do
    case "$seen" in *" $src "*) continue ;; esac
    seen="$seen$src "
    [ -f "$src" ] || continue
    git check-ignore -q "$src" || continue
    # -L too: cp writes through a dangling symlink the PR committed.
    { [ -e "$here/$src" ] || [ -L "$here/$src" ]; } && continue
    case "$src" in
      mise.local.toml | .mise.local.toml | mise.*.local.toml | .mise.*.local.toml)
        shared=()
        for f in mise.toml .mise.toml; do [ -f "$f" ] && shared+=("$f"); done
        if [ ${#shared[@]} -gt 0 ]; then
          overlap="$(comm -12 <(tool_keys "$src") <(tool_keys "${shared[@]}") | paste -sd ' ' -)"
          if [ -n "$overlap" ]; then
            echo "✗ Not copying $src: it pins $overlap, which ${shared[*]} already pins, and a copy here never updates."
            echo "  Drop those from $main/$src, then re-run."
            continue
          fi
        fi
        ;;
    esac
    cp "$src" "$here/$src"
    copied+=("$src")
  done

  if [ ${#copied[@]} -gt 0 ]; then
    echo "✓ Copied gitignored env files: ${copied[*]}"
  else
    echo "• No gitignored env files to copy (already present or none)."
  fi
fi
cd "$here"

# Paranoid mise trusts nothing in a new worktree, then refuses one file per command.
# Copied local configs are mine, so they're trusted even for --untrusted.
# Trusted runs also take gitignored ones already here: --deps-only copies nothing, and git ls-files skips them.
# Not `mise trust --all`: it also walks parent dirs, which sandboxed code can write.
if command -v mise >/dev/null; then
  candidates=()
  if [ "$untrusted" = true ]; then
    local_cfgs=(${copied[@]+"${copied[@]}"})
  else
    local_cfgs=(mise.local.toml .mise.local.toml mise.*.local.toml .mise.*.local.toml)
  fi
  for f in ${local_cfgs[@]+"${local_cfgs[@]}"}; do
    case "$f" in mise.local.toml | .mise.local.toml | mise.*.local.toml | .mise.*.local.toml) ;; *) continue ;; esac
    [ -f "$f" ] && git check-ignore -q "$f" && candidates+=("$f")
  done
  if [ "$untrusted" = false ]; then
    # Same set as review-prs.js's MISE_CONFIG + MISE_VERSION_FILE; a miss fails closed.
    tracked="$(git ls-files)"
    while IFS= read -r f; do
      case "$f" in
        mise.toml | .mise.toml | mise.local.toml | .mise.local.toml | */mise.toml | */.mise.toml | */mise.local.toml | */.mise.local.toml \
          | .config/mise.toml | */.config/mise.toml | .config/mise/config.toml | */.config/mise/config.toml | .mise/config.toml | */.mise/config.toml \
          | .tool-versions | */.tool-versions | .ruby-version | */.ruby-version | Gemfile | */Gemfile)
          candidates+=("$f") ;;
      esac
    done <<<"$tracked"
  fi
  for f in ${candidates[@]+"${candidates[@]}"}; do mise trust --quiet "$here/$f"; done
  [ ${#candidates[@]} -gt 0 ] && echo "✓ mise-trusted: ${candidates[*]}"
fi
echo

# ── 1b. Gems kept inside the main clone (BUNDLE_PATH: vendor/bundle) ────────
# Cloned copy-on-write, not pointed at: near-free on APFS, no bundle install (which would run
# the Gemfile), and nothing done here can reach the main clone's gems.
if [ "$deps_only" = false ] && [ -f "$main/.bundle/config" ] && git -C "$main" check-ignore -q .bundle/config \
  && ! { [ -e "$here/.bundle" ] || [ -L "$here/.bundle" ]; }; then
  mkdir -p "$here/.bundle"
  cp "$main/.bundle/config" "$here/.bundle/config"
  echo "✓ Copied .bundle/config"
fi
if [ "$deps_only" = false ] && grep -qE '^BUNDLE_PATH: "?vendor/bundle"?$' "$here/.bundle/config" 2>/dev/null && [ -d "$main/vendor/bundle" ] \
  && ! { [ -e "$here/vendor/bundle" ] || [ -L "$here/vendor/bundle" ] || [ -L "$here/vendor" ]; }; then
  mkdir -p "$here/vendor"
  if cp -cR "$main/vendor/bundle" "$here/vendor/bundle" 2>/dev/null; then
    echo "✓ Cloned vendor/bundle from the main worktree"
  else
    rm -rf "$here/vendor/bundle"
    echo "• Couldn't clone vendor/bundle (cp -c needs APFS) — $([ "$untrusted" = true ] && echo 'run bundle install yourself once the code is read' || echo 'bundle install runs below unless --skip-install')."
  fi
fi

# ── 1c. Rails asset build output (app/assets/builds) ────────────────────────
# Gitignored, so a new worktree has none and anything that reads it (mailer specs) fails.
if [ "$deps_only" = false ] && [ -d "$main/app/assets/builds" ] \
  && ! { [ -L "$here/app" ] || [ -L "$here/app/assets" ] || [ -L "$here/app/assets/builds" ]; }; then
  built=()
  for f in "$main"/app/assets/builds/*; do
    name="${f##*/}"
    [ -L "$f" ] && continue
    git -C "$main" check-ignore -q "app/assets/builds/$name" || continue
    { [ -e "$here/app/assets/builds/$name" ] || [ -L "$here/app/assets/builds/$name" ]; } && continue
    mkdir -p "$here/app/assets/builds"
    cp -R "$f" "$here/app/assets/builds/$name"
    built+=("$name")
  done
  [ ${#built[@]} -gt 0 ] && echo "✓ Copied app/assets/builds: ${built[*]}"
fi
echo

# ── 2. Install dependencies ──────────────────────────────────────────────────
if [ "$skip_install" = true ]; then
  echo "• Skipping dependency install (--skip-install)."
  exit 0
fi

# Every worktree run, trusted too: review worktrees share this parent dir.
if [ "$deps_only" = false ]; then
  # pnpm and yarn read config from every parent dir, and sandboxed code can write
  # <clone>.worktrees. $HOME's own files are mine and read as user config anyway.
  dir="$(dirname "$here")"
  while [ "$dir" != "$HOME" ] && [ "$dir" != / ]; do
    # A clone root's config already reaches that clone's own installs. The shared .worktrees folder never counts as one.
    if [ -d "$dir/.git" ] && [ "$dir" != "$(dirname "$here")" ]; then
      dir="$(dirname "$dir")"
      continue
    fi
    for f in package.json pnpm-workspace.yaml .npmrc .yarnrc .yarnrc.yml .pnpmfile.cjs .pnpmfile.mjs .corepack.env node_modules; do
      if [ -e "$dir/$f" ] || [ -L "$dir/$f" ]; then
        echo "✗ $dir/$f would configure this install — not installing." >&2
        exit 1
      fi
    done
    dir="$(dirname "$dir")"
  done
fi

if [ "$untrusted" = true ]; then
  # Else the PR picks what runs: .corepack.env can point yarn at any URL, mise auto-installs
  # from the PR's mise.lock, pnpm 10 switches itself to the version packageManager names.
  # The rest back up the per-manager flags below.
  export COREPACK_ENV_FILE=0 MISE_EXEC_AUTO_INSTALL=0 MISE_NOT_FOUND_AUTO_INSTALL=0 \
    npm_config_manage_package_manager_versions=false YARN_IGNORE_PATH=1 \
    YARN_ENABLE_SCRIPTS=false npm_config_ignore_scripts=true
fi

# Route through mise when the repo pins tools with it, so the right node/pnpm
# is used (Homebrew pnpm / system ruby fail in these repos). CI=true keeps pnpm
# non-interactive (it otherwise prompts before resetting an inconsistent store).
# exec, so a caller's timeout signal reaches the package manager, not just this shell.
via=()
if [ -f mise.toml ] || [ -f .mise.toml ] || [ -f mise.local.toml ] || [ -f .mise.local.toml ]; then
  via=(mise exec --)
fi
run() { CI=true exec ${via[@]+"${via[@]}"} "$@"; }

if [ "$untrusted" = false ] && [ -f Gemfile ]; then
  echo "Checking gems with bundler…"
  ${via[@]+"${via[@]}"} bundle check || ${via[@]+"${via[@]}"} bundle install
  echo
fi

# From packageManager, not `yarn --version`: running yarn is what corepack hijacks.
yarn_is_classic() {
  local major
  major="$(grep -oE '"packageManager"[[:space:]]*:[[:space:]]*"yarn@[0-9]+' package.json | grep -oE '[0-9]+$' || true)"
  if [ -n "$major" ]; then [ "$major" = 1 ]; else [ ! -f .yarnrc.yml ]; fi
}

if [ -f pnpm-lock.yaml ]; then
  echo "Installing dependencies with pnpm…"
  flags=(--frozen-lockfile)
  # --ignore-scripts doesn't cover the pnpmfile, and package.json can pull one in.
  [ "$untrusted" = true ] && flags+=(--ignore-scripts --ignore-pnpmfile)
  run pnpm install "${flags[@]}"
elif [ -f yarn.lock ]; then
  echo "Installing dependencies with yarn…"
  if yarn_is_classic; then
    flags=(--frozen-lockfile)
    [ "$untrusted" = true ] && flags+=(--ignore-scripts)
  else
    flags=(--immutable)
    [ "$untrusted" = true ] && flags+=(--mode=skip-build)
  fi
  run yarn install "${flags[@]}"
elif [ -f package-lock.json ] || [ -f npm-shrinkwrap.json ]; then
  echo "Installing dependencies with npm…"
  flags=(--no-audit --no-fund)
  [ "$untrusted" = true ] && flags+=(--ignore-scripts)
  run npm ci "${flags[@]}"
elif [ -f package.json ] && [ "$untrusted" = true ]; then
  echo "✗ --untrusted needs a lockfile — not installing." >&2
  exit 1
elif [ -f package.json ]; then
  echo "Installing dependencies with npm (no lockfile)…"
  run npm install
else
  echo "• No package.json — skipping dependency install."
  echo
  echo "✓ Worktree bootstrap complete: $here"
fi
