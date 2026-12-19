# t-configs

Personal dotfiles and system configuration. Clone once, run the install script, and you're set up.

## Quick Start

```bash
git clone git@github.com:tseitz/t-configs.git ~/t-configs
cd ~/t-configs
./install.sh
```

The install script is idempotent — safe to run multiple times. It will:

1. Install [Homebrew](https://brew.sh) (if not already installed) — skipped on Arch
2. Install all packages from the `Brewfile` (`Pacfile` via pacman on Arch)
3. Install [oh-my-zsh](https://ohmyz.sh) with custom plugins (the prompt is starship, not an oh-my-zsh theme)
4. Install default runtimes via [mise](https://mise.jdx.dev) (global tools from `dotfiles/.config/mise/config.toml`)
5. Symlink dotfiles to their expected locations
6. Install every Claude Code plugin marked `true` in `enabledPlugins` (see below)
7. Create `.zshrc-env-vars` (private secrets) and `.zshrc-local` (machine-specific overrides) from example templates

### Work machines

Work-only plugins and marketplaces live in `dotfiles/.claude/settings.work.json` and apply only where the gitignored `dotfiles/.work-machine` marker exists:

```bash
./install.sh --work    # mark this a work machine — once, then sticky
```

Pass it on the first install of a work machine. Personal machines never see the work set. The marker is deliberately explicit rather than read off `.gitconfig-work`, which `install.sh` seeds with a placeholder email in the same step that seeds `settings.json` — so at first-install time it always looks personal.

### On a machine that's already set up

Use `--check` and `--sync` instead of a bare `./install.sh`:

```bash
./install.sh --check   # report drift, change nothing
./install.sh --sync    # non-interactive, add-only: create what's missing
./install.sh --links   # symlinks only (incl. per-skill links), add-only, non-interactive
```

`--check` audits every symlink, lists dangling links and stale `.bak` files, diffs the installed Claude plugins against the wanted list, and runs `brew bundle check`.

The wanted list is `enabledPlugins` in `settings.base.json` (plus `settings.work.json` on a work machine) — every key set to `true`. `dotfiles/.claude/plugins/installed_plugins.json` is **not** it: that file is Claude Code's runtime state, holding absolute install paths and git SHAs, and it is gitignored, so a fresh clone never had it and step 6 silently installed nothing.

`--sync` runs every step non-interactively but refuses the single destructive branch in `create_symlink`: where a real file — or a link to somewhere else — already occupies a destination, it reports the drift and leaves it alone rather than moving it to `.bak`. So `--sync` can only ever add. Run a bare `./install.sh` when you actually want the repo copy to take over a destination that has local content; that path backs the original up first, to a `.bak` name that doesn't already exist.

Other flags: `--yes` (non-interactive, destructive branch enabled), `--dry-run` (list steps only), `--verbose` (also print already-correct symlinks, which are otherwise summarised as a count).

`create_symlink` skips any source that isn't present in the repo, so link lines for files you haven't added yet are inert rather than producing dangling symlinks — add the file and the link starts working with no script edit.

## Private Environment Variables

Secrets and API keys live in `dotfiles/.zshrc-env-vars`, which is **gitignored**.

On a fresh machine, the install script creates this file from the example template. Fill in your values:

```bash
nvim ~/t-configs/dotfiles/.zshrc-env-vars
```

See `dotfiles/.zshrc-env-vars.example` for the full list of supported variables.

## Machine-Specific Overrides

Per-machine customizations (e.g. different PATH entries, tool versions) go in `dotfiles/.zshrc-local`, which is **gitignored**.

This file is sourced **last** in `.zshrc`, so anything in it overrides or extends the shared defaults. On a fresh machine, the install script creates it from the example template:

```bash
nvim ~/t-configs/dotfiles/.zshrc-local
```

See `dotfiles/.zshrc-local.example` for examples.

## Editor Settings (VS Code and Cursor)

Both VS Code and Cursor share the same config files, symlinked into each editor's User directory when that editor is installed:

| File | Description |
|------|-------------|
| `dotfiles/.config/editors/settings.json` | Shared User settings. Editor-specific keys (e.g. `cursor.*`) are ignored by the other editor. |
| `dotfiles/.config/editors/keybindings.json` | Shared keybindings. Includes Cursor's `cmd+i` (agent) binding — harmless in VS Code. |
| `dotfiles/.config/editors/snippets/` | 6 language snippet files (`javascript`, `javascriptreact`, `python`, `solidity`, `typescript`, `typescriptreact`). |

To pull your current settings into the repo:

- **macOS:**
  `cp ~/Library/Application\ Support/Code/User/settings.json ~/t-configs/dotfiles/.config/editors/settings.json`
- **Linux:**
  `cp ~/.config/Code/User/settings.json ~/t-configs/dotfiles/.config/editors/settings.json`

### Extensions

Shared extension lists live in `dotfiles/.config/editors/`:

| File | Description |
|------|-------------|
| `extensions.txt` | Extensions installed in both VS Code and Cursor |
| `extensions.cursor-skip.txt` | Microsoft-only extensions (not on Open VSX) — skipped in Cursor |
| `extensions.cursor-only.txt` | Anysphere replacements for the Microsoft-only extensions |

Install missing extensions with:

```bash
./scripts/sync-editor-extensions.sh           # install missing in both editors
./scripts/sync-editor-extensions.sh --check   # report missing, change nothing
./scripts/sync-editor-extensions.sh --cursor-only
```

The script is add-only: it installs missing extensions but never uninstalls. VS Code gets the full shared list plus the Microsoft-only extensions; Cursor gets the shared list minus the Microsoft-only plus the Anysphere replacements.

## Agent Skills

Agent skills live in **`dotfiles/.agents/skills/`**, the cross-tool location. `~/.agents` is a symlink to `dotfiles/.agents`, and `~/.claude/skills` is a real directory of per-skill symlinks into it. Each skill is a subdirectory with a `SKILL.md`.

**Cursor reads skills natively** from both `~/.agents/skills` and `~/.claude/skills`, so no `~/.cursor/skills` link is needed. `install.sh` cleans up dangling `~/.cursor/skills` and `~/.cursor/mcp.json` symlinks that pointed into the repo from earlier experiments (never touching real files).

**Personal-only skills** go in `dotfiles/.agents/skills-personal/` and are linked into `~/.claude/skills` only on personal machines (not work). This keeps personal tools out of the work environment.

**Installing a third-party skill:** the `npx skills` CLI writes into `~/.agents/skills`, i.e. straight into this repo, and creates the Claude link. Then commit `dotfiles/.agents/` (including the tracked `.skill-lock.json`, which lets `npx skills update -g` work on every machine):

```bash
npx skills add <repo> --skill <name> -g -y
```

On another machine, `git pull` then `./install.sh --links` to create the new links. Where `~/.agents` is still a real directory, migrate once with `mv ~/.agents ~/.agents.bak && ./install.sh --links`.

**Adding a skill from GitHub:** From the repo root, pass the GitHub "tree" URL for the skill directory. The skill name defaults to the last path segment; you can override it with a second argument:

```bash
./scripts/add-skill-from-github.sh "https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices"
# → adds dotfiles/.agents/skills/react-best-practices

./scripts/add-skill-from-github.sh "https://github.com/anthropics/skills/tree/main/skills/webapp-testing" my-name
# → adds dotfiles/.agents/skills/my-name
```

The script uses a sparse checkout to fetch only that directory. Run it again with the same URL to update from upstream.

## What's Included

| File | Description |
|------|-------------|
| `dotfiles/.zshrc` | Zsh configuration — aliases, functions, PATH, tool init. Also exports `T_WORK` in a work repo (a `chpwd` hook asking `.claude/scripts/is-work-repo`) so tools with no directory mechanism of their own can behave differently at work — currently starship's kubernetes/gcloud modules, via `detect_env_vars`. `install.sh --check` asserts `is-work-repo`'s `WORK_ROOT` agrees with `.gitconfig`'s `includeIf` path, since a mismatch breaks the prompt and the work commit identity together. |
| `dotfiles/.zshenv` | Zsh environment — Homebrew PATH, Cargo/Rust |
| `dotfiles/.zshrc-env-vars.example` | Template for private environment variables |
| `dotfiles/.zshrc-local.example` | Template for machine-specific overrides |
| `dotfiles/.gitconfig` | Git configuration — user, LFS, default branch, pull strategy, SSH URL rewrites |
| `dotfiles/.gitconfig-work.example` | Template for the work commit identity. `install.sh` copies it to `dotfiles/.gitconfig-work`, which is **gitignored** (this repo is public) and pulled in by `.gitconfig`'s `includeIf` for repos under `~/Code/presentation/`. Not symlinked — referenced by repo path. Fill in the real email after install: git ignores a missing include silently, so a placeholder means work commits get the personal email. |
| `dotfiles/.zprofile` | Login-shell PATH (Docker Desktop CLI) |
| `dotfiles/.hushlogin` | Suppresses macOS "Last login" terminal banner |
| `dotfiles/.config/nvim/` | Neovim configuration (LazyVim) |
| `dotfiles/.config/editors/settings.json` | Shared VS Code + Cursor User settings |
| `dotfiles/.config/editors/keybindings.json` | Shared keybindings |
| `dotfiles/.config/editors/snippets/` | 6 language snippet files |
| `dotfiles/.config/editors/extensions.txt` | Shared extension list |
| `dotfiles/.config/editors/extensions.cursor-skip.txt` | Microsoft-only extensions (skipped in Cursor) |
| `dotfiles/.config/editors/extensions.cursor-only.txt` | Anysphere replacements for Cursor |
| `dotfiles/.agents/` | Agent skills (`skills/`, own and third-party) and the tracked `.skill-lock.json`; `~/.agents` links here |
| `dotfiles/.claude/` | Claude Code config — rules, agents, commands, scripts, output styles, `CLAUDE.md` |
| `mise.toml` | Default runtimes managed by mise (e.g. Node) |
| `Brewfile` | Homebrew packages, casks, and dependencies (macOS) |
| `Brewfile.wsl` | Homebrew formulae for WSL/Linux (no casks) |
| `Pacfile` | Arch/Omarchy packages, installed with `pacman -S --needed` |
| `dotfiles/.zshrc-omarchy` | Omarchy's bash defaults (aliases, fns, env, keybindings) bridged to zsh |
| `dotfiles/.config/starship.toml` | Prompt config, shared by every machine |
| `winget-packages.json` | Windows app list for `winget import` (Docker, Chrome, mise, etc.) |
| `install.sh` | Bootstrap script for new machines (macOS / WSL / Arch) |
| `install-windows.ps1` | Sync Claude config, VS Code settings, `.gitconfig` to native Windows (run from repo root in PowerShell) |
| `dotfiles/.zshrc-local.example.wsl` | Example WSL overrides for `brew_prefix` and PATH |

## Arch / Omarchy

Arch machines use **pacman, not Homebrew**. Every formula in `Brewfile.wsl` is in the
official Arch repos, so installing linuxbrew would put a second `git`, `neovim` and
`deno` ahead of `/usr/bin` on `PATH` for no benefit. `install.sh` detects Arch from
`/etc/os-release` (`ID` or `ID_LIKE`) and installs `Pacfile` with
`sudo pacman -S --needed` instead. The one interactive moment is pacman's sudo prompt.

```bash
git clone git@github.com:tseitz/t-configs.git ~/t-configs
cd ~/t-configs
./install.sh
```

`--check` reports Pacfile drift with `pacman -T`, which treats a renamed provider
(`mise-bin` for `mise`) as satisfied.

**Omarchy** is detected separately (`ID=omarchy`) and is narrower than Arch — it
gates the one place Omarchy owns config this repo must not take over:

- **`~/.config/nvim` is left alone.** Omarchy ships a LazyVim wired into the system
  theme (`omarchy-theme-hotreload`, transparency, `all-themes`). This repo's nvim
  config is near-stock LazyVim, so linking it over the top would trade real desktop
  integration for nothing.

`~/.claude/skills` is linked per skill on every OS, not as a directory: Omarchy symlinks its own `diagnose-crash` and `omarchy` skills into it, and npx adds links there too, so a whole-directory link would remove or pollute them. The cost is that a newly committed skill appears on the next `./install.sh --links` (or `--sync`) rather than instantly.

`.hushlogin` (a macOS-only file) and the VS Code settings link (when `code` isn't
installed) are skipped on every non-macOS machine.

### Omarchy's shell defaults under zsh

Omarchy is bash-first: its aliases, functions, env vars and keybindings live in
`/usr/share/omarchy/default/bash/` and are wired in through `/etc/skel/.bashrc`.
Changing the login shell to zsh drops all of it.

`dotfiles/.zshrc-omarchy` bridges the gap. It **sources Omarchy's own files** where
they're written in the syntax bash and zsh share (`env-bootstrap`, `envs`, `aliases`,
`fns/*`) rather than keeping a translated copy that would go stale on the next Omarchy
update, and provides zsh equivalents for the four genuinely bash-only files:

| Omarchy file | zsh replacement |
|---|---|
| `shell` | `setopt` history options; `unsetopt HASH_CMDS` for mise |
| `init` | `zoxide init zsh`, fzf's `*.zsh` files, `try`. mise and starship are not repeated — `.zshrc` initialises both on every platform |
| `inputrc` | ZLE: `up-line-or-beginning-search` on the arrows, menu completion, case-insensitive matching |
| `completions` | no port — `omarchy <tab>` won't complete subcommands |

It is sourced from `.zshrc` just after oh-my-zsh, so `compinit` already exists and the
personal aliases further down still win where the two collide. On a machine without
Omarchy it returns immediately.

**Known gap:** `format-drive` prompts with `read -rp`, and zsh reads `-p` as "from the
coprocess" rather than "prompt". It fails closed — the confirmation reads empty and the
function aborts before touching the disk — but it can't succeed under zsh either. Run
that one from bash.

### Prompt

starship, on every platform. It is one binary across bash/zsh and macOS/Linux, it
renders in about 5ms against spaceship's 32ms, and its colours are ANSI — so on
Omarchy it follows a theme switch, which a fixed-colour oh-my-zsh theme cannot.

`dotfiles/.config/starship.toml` is the canonical config and is symlinked on every
machine, so the prompt is identical everywhere. Omarchy seeds its own copy from
`/etc/skel` once and never rewrites it — its upgrade path is hash-gated, so a
symlink is skipped — which is why the repo can own this file but not the nvim config.

The config shows directory, git branch and git status only. To get language
versions back, add `$nodejs$python` (etc.) to `format` in that file. To go back to
an oh-my-zsh theme, set `ZSH_THEME` in `.zshrc-local`.

## Windows (WSL)

On Windows you can use WSL for the same shell/tooling and winget for GUI apps.

**In WSL:** Clone the repo (e.g. under `/mnt/c/Users/.../t-configs`). Run `./install.sh`; it detects Linux and uses `Brewfile.wsl` (formulae only, no casks) automatically.

```bash
cd /mnt/c/Users/tdsei/Code/t-configs   # or your path
./install.sh
```

If mise/Node fails with `libatomic.so.1`, install the system library then re-run: `sudo apt-get install libatomic1` then `mise install` or `./install.sh`. If you see `$'\r': command not found` when sourcing dotfiles, fix line endings: `sed -i 's/\r$//' dotfiles/.zshrc-env-vars dotfiles/.zshrc-local` (and re-copy from the `.example` files if needed).

Use **zsh** to load the config (not bash): run `zsh` then `source ~/.zshrc`. To set zsh as default on WSL, add Homebrew's zsh to allowed shells then run chsh: `echo '/home/linuxbrew/.linuxbrew/bin/zsh' | sudo tee -a /etc/shells` then `chsh -s $(which zsh)` (log out and back in). Override Mac paths in `dotfiles/.zshrc-local` (e.g. set `brew_prefix` for Linux Homebrew). Copy the WSL example: `cp dotfiles/.zshrc-local.example.wsl dotfiles/.zshrc-local` then edit.

**Native Windows (outside WSL):** From PowerShell in the repo root, run `.\install-windows.ps1` to sync the Claude Code config, VS Code settings, and `.gitconfig`. Directories are junctioned, so the repo stays the source of truth. Single files need a real symlink, which Windows only permits with Developer Mode on or an elevated shell — otherwise the script copies them and warns that edits won't flow back. `settings.json` is seeded once and then owned by that machine, same as on macOS.

**Windows apps (winget):** From PowerShell in the repo root:

```powershell
winget import -i winget-packages.json --accept-package-agreements
# or
.\scripts\install-winget.ps1
```

Includes Docker Desktop, Google Chrome, Google Drive, mise, PowerToys, Windows Terminal, Ollama. Fira Code is not in winget — install manually from [Fira Code releases](https://github.com/tonsky/FiraCode/releases) if you use it.

## Updating

After pulling changes, re-run the install script to pick up any new packages or symlinks:

```bash
cd ~/t-configs
git pull
./install.sh
```

## Adding a New Dotfile

1. Add the file to `dotfiles/`
2. Add a `create_symlink` line in `install.sh`:
   ```bash
   create_symlink "$DOTFILES_DIR/.your-config" "$HOME/.your-config"
   ```
3. Run `./install.sh` to create the symlink
