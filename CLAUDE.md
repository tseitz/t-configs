# t-configs

My dotfiles, shared across my work and personal machines. Understand how the Claude config
syncs before editing anything under `~/.claude/`:

- **Symlinked → editing = editing the repo.** `~/.claude/CLAUDE.md`, plus `~/.claude/{rules,
  agents,commands,scripts,output-styles}` and `statusline-command.sh`, are
  symlinks into `~/t-configs/dotfiles/.claude/`. (`install.sh` also has call sites for
  `AGENTS.md`, `README.md`, `hooks/` and a few plugin files that aren't in the repo; it
  skips them by design, so re-adding the file revives the link.)
- **Skills live in `dotfiles/.agents/skills/`, not under `.claude/`.** Own and third-party
  alike. `~/.agents` is a symlink to `dotfiles/.agents`, so the `npx skills` CLI (which writes
  to `~/.agents/skills`) writes straight into this repo. `~/.claude/skills` is a real directory
  of per-skill symlinks into it, made by `install.sh` on every OS. Claude Code does not read
  `~/.agents/skills` itself, and a whole-directory link would break when npx adds its own
  links there.
- **Install third-party skills with `npx skills add <repo> --skill <name> -g -y`** (plain: no
  `--copy`, no `-a`). It writes into `~/.agents/skills` (= this repo) and makes the Claude link.
  Then commit `dotfiles/.agents/`. `dotfiles/.agents/.skill-lock.json` is tracked: the CLI
  writes it and it records each skill's source, so `npx skills update -g` works on both
  machines. On the other machine: `git pull`, then `./install.sh --links` (links only, add-only,
  non-interactive). The SessionStart drift hook (`settings-drift.js`) warns about missing or
  dangling skill links and about `~/.agents` not being linked.
  - First time on a machine where `~/.agents` is a real directory:
    `mv ~/.agents ~/.agents.bak && ./install.sh --links`.
  - Non-goals: tools that read `~/.agents/skills` (Codex, Cursor, ...) see every skill,
    including Claude-specific ones. Accepted. Gitignored work-only skills are not synced; move
    them into `dotfiles/.agents/skills/` by hand on each machine.
- **`settings.json` is NOT symlinked** — it's seeded once from `settings.base.json`,
  then owned by this machine (Claude Code rewrites it atomically; a symlink would break
  that). So:
  - Change that should be **shared across machines** → edit
    `~/t-configs/dotfiles/.claude/settings.base.json`.
  - **This-machine-only** tweak → edit `~/.claude/settings.json` (or
    `~/.claude/settings.local.json` for account-specific overrides).
  - Never assume editing `~/.claude/settings.json` syncs — it does not.
- **Editing `settings.base.json` does NOT reach a machine that is already set up.**
  `install.sh` seeds it once and then leaves it alone forever, by design. A `SessionStart`
  hook (`scripts/settings-drift.js`) closes that gap: it warns when the base has **additive
  entries** this machine lacks — `permissions.{allow,ask,deny}` entries, `enabledPlugins`,
  `extraKnownMarketplaces` and `modelSettings` keys, a marketplace's `autoUpdate` flag when this machine's
  entry has none, and hook commands per event. Run
  `./install.sh --sync-lists` to append them (it also registers new marketplaces and installs
  missing wanted plugins, via `scripts/sync-plugins.js`), or `./install.sh --check` to see the
  report on demand.
  - Only additive entries are compared. Values (model, output style, a plugin toggled off)
    differ between machines on purpose, so diffing whole files is pure noise.
  - **Removing a key from the base never removes it from a set-up machine.** A key that must
    go, or an env var `.zshrc` owns per repo (settings `env` would override it), goes in
    `RETIRED_KEYS` in `settings-drift.js`: the hook warns and `--sync-lists` deletes it.
  - **Claude's privacy env vars live in `t_work_context` in `.zshrc`.** Use the single-purpose
    ones there. Never `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`: at any value it stops
    auto-updates, feature flags (Code Mode) and claude.ai plugins.
  - **The goal is that anything able to drift between machines gets a warning there.** The
    hook also reports unpushed, uncommitted or unpulled t-configs commits, and the warnings
    from `install.sh --check` (links, packages, installed plugins, leftovers). Those are slow,
    so they run detached and the *next* session shows the result, with its age. New sync
    mechanism → add its check to `install.sh --check` and the hook picks it up.
  - The check is **one-directional**: base → machine. Something you add locally still has
    to be copied into `settings.base.json` by hand to reach your other machine.
  - `dotfiles/.claude/settings.json` is a gitignored local snapshot written by two hooks.
    It is a backup, **not** a sync path — it never leaves the machine.
- **Work-only config lives in `settings.work.json`, gated on a marker.** Work plugins
  (Atlassian, the `presentation-skills` and `inmarket-skills` sets) and their marketplaces
  are in `~/t-configs/dotfiles/.claude/settings.work.json`, which applies **only** on a
  work machine: one carrying `dotfiles/.work-machine` (or `~/Code/presentation`). Create the
  marker with `./install.sh --work` once; it is sticky and gitignored. The base is then merged with the work overlay at seed
  time, and `settings-drift.js` reads both, so a work plugin is not drift on a work machine
  and not wanted on a personal one.
  - Work-ness is **not** inferred from `.gitconfig-work`. `install.sh` seeds that file with a
    placeholder email in the same step that seeds `settings.json`, so at first-install time
    it always looks personal. The explicit marker exists to dodge that ordering trap.
  - Put something in the work file only if it is genuinely work-only. Widening it past
    plugins and marketplaces turns it into a second baseline that has to be kept in step.
  - **Personal-only plugins go in `settings.personal.json`** — the mirror image: it applies
    only on a machine *without* the marker. Same rule: plugins and marketplaces only.
- **`enabledPlugins` in `settings.base.json` is the plugin wanted list.** `install.sh` step 9
  installs every key set to `true` (plus the role overlay's keys: work or personal); `false`
  is a recorded "tried it, don't want it". `plugins/installed_plugins.json` is Claude Code's
  runtime state — gitignored, never seeded, never a wanted list. It held absolute install
  paths and git SHAs, so copying one machine's copy to another wrote paths that were true
  somewhere else, and because it was gitignored a fresh clone never had it at all.
  `settings-drift.js` compares plugin **keys** but never their values, so a plugin toggled
  off here on purpose is not switched back on by a sync.
- **Personal-only skills go in `dotfiles/.agents/skills-personal/`.** `install.sh` links them into
  `~/.claude/skills` on a personal machine and removes those links on a work one. Everything in
  `skills/` reaches both. A machine counts as work if it has the marker *or* `~/Code/presentation`,
  so a forgotten marker does not hand it the personal set.
- **Cursor shares editor config with VS Code and reads skills natively.** Both editors are
  symlinked to the same `dotfiles/.config/editors/` files: `settings.json`, `keybindings.json`,
  and `snippets/`. Editor-specific keys (e.g. `cursor.*`) are ignored by the other editor.
  Cursor reads skills from both `~/.agents/skills` and `~/.claude/skills`, so no
  `~/.cursor/skills` link is needed. `install.sh` cleans up dangling `~/.cursor/skills` and
  `~/.cursor/mcp.json` symlinks that pointed into this repo from earlier experiments (never
  touching real files). Extensions live in `extensions.txt` (shared), `extensions.cursor-skip.txt`
  (Microsoft-only, skipped in Cursor) and `extensions.cursor-only.txt` (Anysphere replacements).
  Run `./scripts/sync-editor-extensions.sh` to install missing extensions.
- **Grok is personal-only and reads the Claude setup live** (CLAUDE.md, skills, plugins, hooks,
  MCP servers), so don't port things to it. Only its exceptions live here: `WANTED` in
  `scripts/grok-config.js`, merged into `~/.grok/config.toml` by `install.sh` step 14 and checked by
  `--check`. It blocks named MCP servers; any other server added to Claude reaches Grok too.
  - **Leave Grok's "import Claude settings" prompt alone.** Accepting *or* dismissing it stops Grok
    following `enabledPlugins`.
  - Grok-only skills go in `~/.grok/skills`.
- **There are TWO work/personal axes, and picking the wrong one is the usual mistake.**
  `.work-machine` above is the *machine* axis: it answers "what does this machine have
  installed" (plugins, packages, credentials), which cannot be directory-scoped. The
  *repo* axis is `dotfiles/.claude/scripts/is-work-repo`: a repo is work when it sits under
  `~/Code/presentation` or its origin is a work org. It answers "how should a tool behave in
  this project". Two consumers: the `chpwd` hook in `dotfiles/.zshrc` exports `T_WORK`
  from it, and the Claude `SessionStart` hook `workflow-context.js` injects
  `dotfiles/.claude/workflows/work.md` or `personal.md` from it. The work machine is both
  work and personal — it carries the marker *and* is where t-configs itself is edited — so a
  machine-level switch would leak work config into personal work.
  - **Reach for the tool's own directory mechanism first.** `.gitconfig`'s `includeIf`,
    VS Code folder settings and per-repo `mise.toml` already do this properly. `T_WORK`
    exists for tools that have *no* such mechanism — starship is the only current consumer,
    because it supports neither includes nor conditionals, only `detect_env_vars`.
  - **Gate on presence, never on value.** `detect_env_vars = ["T_WORK"]` hides a module
    when the variable is absent, so "personal" must mean *unset*. Setting `T_WORK=0` would
    read as work.
  - `WORK_ROOT` in `is-work-repo` and the `includeIf` path in `.gitconfig` are the same fact
    in two files. `./install.sh --check` asserts they agree, because otherwise moving the work
    root would silently break the prompt *and* send work commits from the personal email.
    `T_WORK_FORCE=1` forces work for a clone that neither rule catches.
  - **Claude Code's own plugin settings stay on the machine axis — this was checked, don't
    redo it.** `enabledPlugins` and `extraKnownMarketplaces` are settable in *any* scope
    including project settings, so a directory split looks available. It isn't useful here:
    Claude Code anchors project settings on the **git repository root**, and the
    presentation workspace is 12 independent clones rather than a monorepo — each nested
    repo resolves to itself, which is why several already carry their own
    `.claude/settings.local.json`. Covering work would mean the same declaration copied into
    13 repo roots, most of them team-visible. One `settings.work.json` on the machine axis is
    strictly better, and installing a plugin is "what this machine has" anyway.
- **Work machines get LaunchAgents** from `install.sh` step 13: `dev.tseitz.review-prs` (every
  10 min), `dev.tseitz.receive-reviews` (every 10 min), `dev.tseitz.review-sla` (every 15
  min) and `dev.tseitz.worktree-prune` (every 4 hours, removes finished worktrees), each running
  its script through `scripts/launchd-run.sh`, logging to
  `~/Library/Logs/<job>.log`. Their health (not loaded, failed last exit, no success in 2×
  interval) shows in `./install.sh --check`, so at session start. Run
  `receive-reviews.js --baseline` once per machine before the first run. `review-sla` and
  `worktree-prune` run without herdr. `review-sla`'s macOS notification
  (via `osascript`, so Script Editor needs notification permission) is the 4-working-hour
  review SLA nag, plus unposted pending
  reviews. Working hours follow the machine's time zone. A job's first failed run sends a macOS
  notification with its error line; it re-arms after the next success (`~/.local/state/<job>.failed`).
- When in doubt about whether something syncs, check if the target is a symlink
  (`ls -l`) before editing.

## Rules and what enforces them

Maintained by the `correct` skill. A rule enforced only by prose that breaks again moves up a level.

| Rule (where it is written) | Enforced by |
|---|---|
| Ask before a force push, `--no-verify`, `reset --hard`, `filter-branch` (`CLAUDE.md` Git safety) | `permissions.ask` |
| Ask before anything that notifies people: comments, reviews, reviewers, Gmail, Notion, Calendar, Jira (`CLAUDE.md`) | `permissions.ask`; Slack and `gh api` posts are prose only |
| Work PRs open as drafts, never marked ready, merge asks (`CLAUDE.md`, `workflows/work.md`) | `hooks/work-pr-guard.js`: catches honest mistakes, not evasion. Unusual syntax (`-Rowner/x`, `cd "$X"`, `bash -c`, `gh api`) passes on purpose |
| Work review comments go into one pending review, never submitted by an agent (`workflows/work.md`) | `hooks/work-pr-guard.js` |
| A PR body follows the `pr-description` skill (`development-workflow.md`) | `hooks/pr-description-guard.js` |
| Never `git add -A`; no `/dev/stdin`; never `mise trust --untrust <dir>` (`commit` skill, `CLAUDE.md`) | `hooks/shell-guard.js` |
| zsh word-splitting and `$var:x` traps (`CLAUDE.md`) | `hooks/zsh-trap-guard.js` |
| Never weaken a linter or formatter config | `hooks/config-protection.js` |
| One skill per name; never `mattpocock-skills:pr` | `permissions.deny` |
| Comments: trap, not story (`coding-style.md`) | `hooks/post-edit-comment-*.js` reminders; the judgment is prose |
| Work root and work orgs agree across `is-work-repo` and `.gitconfig` | `install.sh --check` |
| Settings, links and plugins match the base on every machine | `settings-drift.js` at session start |
| Worktrees go in `<clone>.worktrees/`, never inside the repo (`worktree` skill) | `hooks/worktree-create.js` for Claude Code's own; `worktreePath` in `scripts/lib/git.js` for my scripts; `worktree-prune.js --check` warns on any elsewhere |
| Tiering, verify before done, friction log, findings go to me not a backlog | prose (judgment) |
