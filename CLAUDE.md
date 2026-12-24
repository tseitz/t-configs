# t-configs

My dotfiles, shared across my work and personal machines. **Before changing one of these areas,
read its section in `docs/claude-config.md`:** third-party skills, settings sync, work/personal
overlays, Cursor, Grok, LaunchAgents, and the table of which hook or check enforces which rule.

## What syncs

Unsure whether something syncs? `ls -l` it first.

- **Symlinked, so editing it edits this repo:** `~/.claude/CLAUDE.md`, `~/.claude/{rules,agents,
  commands,scripts,output-styles}` and `statusline-command.sh` → `dotfiles/.claude/`.
  `install.sh` also has call sites for files that aren't in the repo; it skips them by design.
- **Skills live in `dotfiles/.agents/skills/`**, own and third-party alike. `~/.agents` links to
  `dotfiles/.agents`; `~/.claude/skills` is a real directory of per-skill links made by
  `install.sh`. Don't turn it into one whole-directory link. After adding a skill by hand:
  `./install.sh --links`.
- **Third-party skills:** `npx skills add <repo> --skill <name> -g -y`, with no `--copy` or `-a`.
  Then commit `dotfiles/.agents/`, lock file included.
- **`~/.claude/settings.json` does NOT sync.** It is seeded once, then owned by the machine.
  - Shared change → `dotfiles/.claude/settings.base.json`, then `./install.sh --sync-lists` on each
    set-up machine. It only appends entries: a changed value never arrives, and a removed key stays
    unless it is added to `RETIRED_KEYS` in `settings-drift.js`.
  - This machine only → `~/.claude/settings.json`.
  - `dotfiles/.claude/settings.json` is a gitignored backup, not a sync path.

`./install.sh --check` reports drift, and a SessionStart hook shows the same. **Anything that can
drift between machines needs a check there**, so a new sync mechanism adds its own.

## Work or personal: two axes

Picking the wrong one is the usual mistake.

- **Machine: what is installed.** Work means `dotfiles/.work-machine` or `~/Code/presentation`
  exists. Plugins and marketplaces go in `settings.base.json` (both), `settings.work.json` or
  `settings.personal.json`, and nothing else goes in those two overlays. Personal-only skills go in
  `dotfiles/.agents/skills-personal/`.
- **Repo: how a tool behaves in this project.** `dotfiles/.claude/scripts/is-work-repo` decides. It
  drives `T_WORK` in `.zshrc` and which `dotfiles/.claude/workflows/` file a session gets. Use the
  tool's own directory mechanism first (`includeIf`, folder settings, `mise.toml`). Gate on
  `T_WORK` being set, never on its value.
- **Claude plugins stay on the machine axis.** A per-directory split was checked and rejected.

## Traps

- **Claude's privacy env vars live in `t_work_context` in `.zshrc`.** Never set
  `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`: at any value it stops auto-updates, feature flags and
  claude.ai plugins.
- **`plugins/installed_plugins.json` is runtime state**, never a wanted list. `enabledPlugins` is the
  wanted list; `false` there means "tried it, don't want it".
- **Grok reads this Claude setup live**, so don't port things to it. Leave its "import Claude
  settings" prompt alone: accepting or dismissing it breaks that.
