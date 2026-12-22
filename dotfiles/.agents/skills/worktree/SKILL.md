---
name: worktree
description: Where and how to make a git worktree once I have approved one — the fixed location, which tool to use, bootstrap, cleanup. Use when creating, opening, listing or removing a worktree. Not permission to make one; ask first.
---

# Worktree

Only after I approve one (or one of my scripts makes it). Claude Code's own worktrees
(`claude --worktree`, `EnterWorktree`, `isolation: 'worktree'`) are fine: the `WorktreeCreate`
hook (`scripts/hooks/worktree-create.js`) puts them in the same place, as `worktree-<name>`.

## Location

Always `<clone>.worktrees/<branch-slug>`, a folder beside the clone (slug: lowercase, `/` → `-`):
`~/Code/projects/app` → `~/Code/projects/app.worktrees/feat-x`. Never inside the repo, where file
explorers and path-less linters walk a second copy of the source. Never improvised, never asked
about. Old ones in `~/Code/worktrees` still get pruned; add none there.

## Which tool

| Wanted | Use |
|---|---|
| A ticket, as a tab in the current workspace | `~/.claude/scripts/pickup-ticket.js` (alias `pickup`) |
| PR reviews, a tab each in `presentation-review` | `~/.claude/scripts/review-prs.js` (`/review-assigned-prs`) |
| A PR of mine got review feedback | `~/.claude/scripts/receive-reviews.js` (LaunchAgent) |
| Ad hoc, its own workspace | `herdr worktree create` (below) |

All produce a plain git worktree; `herdr worktree open` adopts one made any way.

Inside Herdr (`HERDR_ENV=1`), always pass `--cwd` — without it Herdr resolves the repo from the
active workspace and fails with `not_git_worktree`:

```bash
herdr worktree create --cwd <repo> --branch <name> --path <repo>.worktrees/<branch-slug> [--base <ref>]
herdr worktree open --cwd <repo> --branch <name>                    # existing worktree only
herdr worktree list
herdr worktree remove --workspace <id>
```

Always pass `--path`: without it Herdr uses the old `~/Code/worktrees/<repo-name>/<branch-slug>`.

## Bootstrap

Run `~/.claude/scripts/worktree-bootstrap.sh` from inside it. **Read its header first**: it
explains why tracked-files-only breaks local config and what an rspack EMFILE means. It
overrides any skill's own directory or `npm install` steps.

## Cleanup

A worktree is finished when its branch is merged, not when the session ends: review fixes may
still need it. Once it merges, a LaunchAgent on the work machine removes it within hours. To do it
now, or on any other machine, run this from outside the worktree:

```bash
~/.claude/scripts/worktree-prune.js <path> --yes   # no path: every worktree; no --yes: list only
```

- It removes only a merged, clean worktree that no process is in and that holds no ignored file
  the main clone lacks. The local branch stays.
- Your own session is inside it → it answers "in use". Tell me to close the tab and run it after.
- It kept one over ignored files → show me which files. Never add `--force` or delete them yourself.
- `install.sh --check` runs it read-only, so a forgotten one warns at session start.

Others:

- `pr-<n>` worktrees: `review-prs --prune`.
- receive-reviews removes its own once the PR closes, if clean and pushed.
- Herdr workspaces: `herdr worktree remove --workspace <id>` (script-made tabs aren't workspaces).

**One editor per worktree.** Don't `cd` between worktrees in one long-lived nvim: LSP clients
stay rooted where they attached, and claudecode.nvim's lock file points `/ide` at the wrong tree.
