# Global Instructions

## Git safety

NEVER force push (`git push --force`, `--force-with-lease`, or `-f`) without asking
me first. Present the branch and the reason, and wait for my explicit confirmation
before running it — even on a branch I own.

A plain `git push` needs no approval. On personal repos, push after every commit; on work
repos, push feature branches freely.

**Prefer workflows that never need a force push.** Work repos squash-merge, so branch history
is thrown away at merge and a rebase buys nothing that survives. What survives is the reviewer's
place in the review — viewed-file markers, "changes since last review", inline comments — and a
rewrite breaks it.

- To catch a branch up with its base, **merge the base in** (`git merge origin/<base>`), not
  rebase. Same for a stacked child when its parent changes or squash-merges.
- After a squash-merged parent, the merge conflicts only where the child's own changes touch the
  parent's files. Check the base hasn't changed those files since the fork point; if it hasn't,
  the child's side is the resolution.
- Never rewrite a branch once review has started. Force-push only when rewriting is the point
  (e.g. purging a committed secret — rotate it first), and still ask.

## Anything that notifies people — ask first

A push is silent; these are not. Get my explicit OK before any of them:

- **in a work repo** (`~/.claude/scripts/is-work-repo` exits 0): opening a PR that isn't a draft —
  always `gh pr create --draft`; never mark one ready for review. In a personal repo, PRs are
  mine alone: open them ready and merge them without asking.
- requesting reviewers, assigning anyone, or @-mentioning someone
- posting a PR or issue comment, review or reply
- sending anything on my behalf: Slack, email, Jira or Notion comments, calendar invites

Drafting the text for me to send is always fine.

## Friction log

Maintain `~/Code/friction.md`, one global log shared by all my Claude sessions, of anything
that cost real time: a tool that failed mysteriously, a workaround, a wrong turn from a stale
doc. When you lose time to one mid-session, append one line: `date · symptom · fix · project`.
Check this file first when tooling fails in a way that looks environmental. Append only what
slowed work and would recur; don't log one-off typos. Never put secrets in it.

## Tooling traps

- **The Bash tool runs zsh, not bash.** Unquoted `$var` is not word-split (`set -- $p` passes
  one arg), unmatched globs error (`no matches found`), and a word starting `=` expands as a
  command path. Pass args explicitly, quote globs, or wrap the snippet in `bash -c`.
- **mise runs in paranoid mode: trust is tied to file content.** Re-trust after editing
  `mise.toml` or switching to a branch that changes it. `mise trust` takes one path per call
  and version files (`Gemfile`, `.ruby-version`) count, so loop:
  `for f in mise.toml Gemfile .ruby-version; do mise trust "$PWD/$f"; done`. Not `--all`: it
  also trusts parent dirs. Never `mise trust --untrust <dir>`: it also drops every trust under
  it, the global config too. To drop one, delete its link in `~/.local/state/mise/trusted-configs`.
- **The Bash tool and the REPL `$` have no stdin and no terminal.** Reading `/dev/stdin` waits
  forever: pass input as a heredoc, a file, or a base64 argument. `! sudo …` can't ask for a
  password: ask me to run it in a real terminal tab.
- **`git push` may run a test suite first** (pre-push hooks, 1–2 min). From the REPL, give it a
  `.timeout()`, then check `git status -sb`. Don't run the push again because it looks hung.
- **Gmail MCP `search_threads` gives a wrong `messageCount`** (it misses self-replies). Call
  `get_thread` on every thread you act on.
- **Google Drive MCP `create_file` rejects a file under `~/.claude/projects/…/tool-results/`.**
  Copy it into the session scratchpad first, then pass that path.
- **Notion API `object_not_found` on a page the integration shows as "Connected".** Connected
  grants nothing: add the page or database under the integration's own Access settings.
- **Docker build fails with `additional privileges requested: --allow=fs.read=…`** (Compose
  bake entitlements). Prefix that one command with `BUILDX_BAKE_ENTITLEMENTS_FS=0`;
  `COMPOSE_BAKE=false` no longer helps. Don't export it globally.

## Clickable file references

When citing a file location as a clickable link (`path:line`), always use the
**absolute path** (e.g. `/Users/tseitz/Code/.../FlexibleReports.test.tsx:188`),
never a repo-relative one. Absolute paths resolve unambiguously in the IDE even
when the cwd is a git worktree that isn't an open workspace root folder.

## Working with t-configs (my dotfiles repo)

My global Claude config lives in `~/t-configs` and is symlinked into `~/.claude`, so editing it in
place edits the repo. Commit and push so my other machine gets it. `settings.json` is the exception:
it doesn't sync. **Read `~/t-configs/CLAUDE.md` before any config change.**
