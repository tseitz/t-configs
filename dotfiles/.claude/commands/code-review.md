---
description: Fresh-context review of local changes, with a security pass when they cross a trust boundary — run before committing or pushing
argument-hint: "[commit, range or paths — default: uncommitted changes]"
---

# Code Review

> On a work repo, before pushing a branch that will become a PR, use `/team-pr-review` instead.

## 1. Pick the diff

$ARGUMENTS

Nothing named above → the first of these that isn't empty:

1. uncommitted changes: `git diff HEAD` **plus untracked files**
   (`git ls-files --others --exclude-standard`), which `git diff` never shows
2. unpushed commits: `git diff @{u}...HEAD`
3. the last commit

Say which one you reviewed.

## 2. Dispatch, in parallel

Give each agent the exact diff command, the untracked paths, and one line on what the change is for.
Don't tell them what you think of it.

- **`code-reviewer`**, always. A one-line or docs-only change: read it yourself instead.
- **`security-reviewer`**, when the diff meets the trigger in the Review section of
  `development-workflow.md`, however small the diff.
- **A spec check**, only when a spec exists: a path I passed, a ticket or issue the branch or commits
  name, or a spec or plan in the plans dir (`execution.md`) or under `docs/` or `specs/`. None → say
  "no spec". Found → give a subagent the diff and the spec, with this brief:

  > Report (a) what the spec asked for that is missing or partial, (b) behaviour the diff adds that
  > the spec didn't ask for, (c) what looks implemented but wrong. Quote the spec line for each.
  > Under 400 words.

## 3. Check and report

The agents report everything, unsure or not. Filtering is your job: open the code behind each finding,
drop what is wrong, merge duplicates, and say in one line how many you dropped and why.

For each one left: `file:line` (absolute path), what goes wrong and when, and the fix.

| Severity | Meaning | Action |
|---|---|---|
| **blocking** | wrong behaviour, a regression, a security hole, data loss, a leaked secret, a swallowed error | **stop the commit** |
| **suggestion** | works, but at a real maintainability or test-coverage cost | I decide |
| **nit** | style or preference | note it once, don't push |
| **question** | only I can answer it | ask |

Put spec findings under their own **Spec** heading, on the same scale: code can follow every standard
and still build the wrong thing.
