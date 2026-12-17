---
description: Security and quality review of local uncommitted changes — run before committing or pushing
argument-hint: (no arguments)
---

# Code Review

Comprehensive review of uncommitted local changes before commit or push.

---

## Phase 1 — GATHER

```bash
git diff --name-only HEAD
```

If no changed files, stop: "Nothing to review."

---

## Phase 2 — REVIEW

Read each changed file in full. The standards live in `rules/common/coding-style.md` and
the Review section of `development-workflow.md` — apply them, don't restate them here.

If the diff touches auth, user input, database queries, the file system, external API calls,
crypto, or payments, hand it to the **security-reviewer** agent as well.

### Spec — only when one exists

Find what the change was meant to do: a path I passed, a ticket or issue the branch or commits
name, or a spec or plan in the plans dir (`execution.md`) or under `docs/` or `specs/`. None →
skip this step and say "no spec". Found → give a subagent the diff and the spec, with this brief:

> Report (a) what the spec asked for that is missing or partial, (b) behaviour the diff adds that
> the spec didn't ask for, (c) what looks implemented but wrong. Quote the spec line for each.
> Under 400 words.

Report its findings under their own **Spec** heading, on the same severity scale. Don't merge them
into the standards findings: code can follow every standard and still build the wrong thing.

---

## Phase 3 — REPORT

For each finding: **file:line** (absolute path), what's wrong, and the suggested fix. Use the one
severity scale:

| Severity | Meaning | Action |
|---|---|---|
| **blocking** | a secret in the diff, an injection or auth bypass, data loss, an error swallowed so a real failure goes silent | **stop the commit** |
| **suggestion** | a bug or a real maintainability cost, but nothing dangerous ships | warn, author decides |
| **nit** | style or preference | note it once, don't push |

Name the concrete consequence for each finding. If you can't, it's a nit or it's nothing.

> On a work repo, before pushing a branch that will become a PR, use `/team-pr-review` instead.
