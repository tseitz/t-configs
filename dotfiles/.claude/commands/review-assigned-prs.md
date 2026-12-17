---
description: Stage every PR I'm personally asked to review as a tab (nvim + Claude running team-pr-review) in the herdr workspace "presentation-review"
argument-hint: "[--dry-run] [--no-review] [--prune] [PR url | owner/repo#n | repo#n ...]"
---

# Review Assigned PRs

Run the script and relay its report. It does all of the work — find, worktree, tab, Claude — and
is idempotent, so re-running only fills gaps and moves updated PRs forward.

```bash
~/.claude/scripts/review-prs.js $ARGUMENTS
```

Run it with `dangerouslyDisableSandbox: true` and `timeout: 600000`. It needs the herdr socket,
writes into each clone's `.worktrees` folder, and reads gh's keychain token — none of which the sandbox allows —
and each new tab can take ~40s to come up.

- **No arguments** → only PRs where I'm a requested reviewer **by name**. Team-wide requests are
  counted, not staged.
- **PR arguments** → stage exactly those, e.g. a team-requested PR I'm picking up.
- **Not inside herdr** → the script exits non-zero. Say so; don't try to set the tabs up another way.
- **Exit 3 / "another run in progress"** → a scheduled run holds the lock. Say so and suggest
  retrying in a minute.

On work machines it also runs every 10 min with `--prune` via the LaunchAgent
`dev.tseitz.review-prs` (log: `~/Library/Logs/review-prs.log`).

Relay the report as-is, then call out anything that needs me: `failed`/`kept`/`skipped` lines, and
notes saying Claude wasn't started, mise config was ignored, or `deps:` weren't installed. Those
are deliberate: a PR that adds a symlink, or changes (vs trunk) `.claude/`, `.mcp.json` or
`CLAUDE.md`, gets no auto-started Claude; one that changes mise config, `mise.lock` or a `.env*`
file gets its mise config ignored, and a changed or locally edited `.ruby-version`, `Gemfile` or
`.tool-versions` is ignored on its own (note: `mise ignores …`); one that changes package-manager config, the package.json
fields that pick the package manager, the set of lockfiles, patch files, a non-registry lockfile
resolution, or — in a yarn repo — any dependency gets no install. Nor does a worktree holding
files bootstrap didn't write, since a test run in the tab could have planted them.
Otherwise that code would run as me before I've read it. Installs that do run are scripts-off
(`worktree-bootstrap.sh --untrusted`), once per PR head. The review Claude runs unsandboxed, in
my default permission mode (auto), which prompts before riskier commands.

Leave cleanup to `--prune`, which only removes worktrees and tabs of **closed or merged** PRs,
and keeps any tab where Claude is still working.
Submitting a review drops me from the requested list, so "no longer requested" doesn't mean done.
