---
name: commit
description: Always use this skill when committing code changes — never commit directly without it. Covers the staging and commit traps, and the house rules for commit messages. Trigger on any commit, git commit, save changes, or commit message task.
---

# Commit

Which branch to commit on is set by the "Where Work Happens" table in `development-workflow.md`.

## 1. Checks

Run every check the project defines before you commit. Read all of `package.json` scripts (or
`Makefile`, `pyproject.toml`), not only test and lint: `knip`, `typecheck` and `format` pass
unnoticed otherwise. A failing check stops the commit; report it.

## 2. Pick the paths

Pick the files from the request yourself ("the auth changes", "everything except tests") by
reading `git status --porcelain --untracked-files=all` and the diff. List each path by name.

- **Never `git add -A`, `git add .` or `--all`.** `status.showUntrackedFiles=no` can hide
  files, and a workspace root can hold other clones, which `-A` stages as gitlinks unseen.
  A path ending in `/` is a nested repo: skip it and say so.
- Nothing to commit → stop and say so.

## 3. Commit the named paths

```bash
git add -- <new untracked paths>
git commit -F - -- <every path> <<'EOF'
<type>(<scope>): <subject>

<body>
EOF
```

- **Always name the paths.** Another session can share this checkout and its index; plain
  `git commit` takes that session's staged files too.
- **Trap:** a named-path commit takes each file's whole working-tree content, so it drops a
  partial (`git add -p`) stage. When hunks are staged on purpose, use plain `git commit`, and
  check `git diff --cached --name-only` matches your list in the same call.
- **One `git commit` per call, never chained with `;`.** Check the exit code. A commit a hook
  rejects leaves its files staged: fix and retry it before the next one.

## Message

- Conventional Commits. Take the scope from this repo's `git log`; don't invent one.
- Subject under 72 characters, body lines under 100.
- The body says what and why, never how. Omit it when the subject says everything.
