# Development Workflow

> **This doc wins over any skill that disagrees with it.** Skills are tools invoked where a
> workflow calls for one — never an auto-pilot.

**The workflow itself depends on the repo.** At session start, `scripts/hooks/workflow-context.js`
asks `scripts/is-work-repo` and injects one of the files in `~/t-configs/dotfiles/.claude/workflows/`:
`work.md` in a work repo, `personal.md` everywhere else. This file is what both share. Neither
file in context → read the one for this repo yourself.

## Tier everything to the task

Plan depth, execution mode, review depth, model and effort all scale with the task's size and
risk. A one-line fix gets no design doc, no subagent fleet and no two-stage review.

**Intent unclear → talk it through first**, with an approval gate before code. Trivial change:
say what you're doing in one sentence and go.

## Findings found mid-task — ask, never file

A real gap, defect or better approach found while building something else: bring it to me and
default to proposing a fix now. Never write it into a backlog, TODO file, tracker or issue
unless I say to defer it. Filing is a decision to defer, and it is mine to make.

Where a project's CLAUDE.md defines a tracker format, that governs an entry's shape **once I've
agreed to add one**.

## Review

- **`/code-review`** on the diff — one pass for most work.
- **`security-reviewer` is required**, however small the diff, when it touches auth/authz, secrets,
  crypto or payments, or lets untrusted input reach a query, file path, shell command, outbound
  URL or HTML. A query or file read with no outside input doesn't need it.
- **Verify before claiming done.** No "done" or "passing" without fresh command output, always.
- **Findings reach me as blocking / suggestion / nit / question.** Translate agent severities
  on the way out: CRITICAL and HIGH → blocking, MEDIUM → suggestion, LOW → nit. Something only
  I can answer is a question.
- **Secrets** come from env vars or a secret manager, validated at startup so a missing one
  fails loudly. **One may have been exposed → say so immediately and rotate it**; patching the
  leak is not enough.
- **3+ failed fixes → question the architecture**, don't keep patching.
- Incoming PR review comments → `receiving-pr-review`.

## Commit

- **`commit` skill** for every commit.
- **A PR body** follows the **`pr-description`** skill — load it before writing any PR body.
  Never `mattpocock-skills:pr`.

## Which skill for which job

Inside a `/pstack:poteto-mode` run, its playbooks pick. Otherwise:

| Job | Skill |
|---|---|
| Test-first, or a regression test | `tdd` |
| A hard bug or a perf regression | `mattpocock-skills:diagnosing-bugs` |
| Explain code, a change or a subsystem | `teach`; one half only: `/pstack:how`, `/pstack:why` |
| Learn a new topic over many sessions | `/learn` |
| Review my diff | `/code-review` |
| Break a diff, keeping only findings a run proves | `/pstack:interrogate` |
| What else a change could break | `/pstack:blast-radius` |
| A rule keeps getting broken | `correct` |
| Stress-test a plan by questioning me | `mattpocock-skills:grilling` |
| A throwaway prototype | `mattpocock-skills:prototype` |
| Research outside sources | `mattpocock-skills:research` |

## Where work happens

### A. Directory: my primary clone, never a worktree unless I approve one

Ask **before** creating a worktree, with a line or two on why a branch won't do. Never create
one silently, as a "safety" default, or because a skill pulls one in — plan execution included.
Claude Code's own worktrees (`claude --worktree`, `EnterWorktree`, `isolation: 'worktree'`) are
fine once approved: a hook puts them beside the clone, in `<clone>.worktrees/`, like all the others.

Carve-out: worktrees my scripts make (`review-prs`, `pickup-ticket`, `receive-reviews`) need
no per-use approval. Once I approve one, the `worktree` skill has the location and tooling.

**After a worktree's branch merges, clean it up** with `~/.claude/scripts/worktree-prune.js <path>
--yes`. It checks for unsaved work itself and needs no approval.

### B. Branch: personal → default branch; work → feature branch

| Repo | Where I commit |
|---|---|
| **Personal** (e.g. `tseitz/t-configs`) | **directly on the default branch.** Don't branch, ask or offer. Commit and push. |
| **Work** (`is-work-repo` exits 0) | **a feature branch** off that repo's base. Never commit to the base. |

Work bases vary — several are `develop`, MCM uses `development` — so confirm the base before
branching or opening a PR.

### C. Reading another repo: its base branch, never its working tree

A cross-repo check (a caller, a contract, a shared type) reads the other repo at
`origin/<base>`: `git -C <clone> fetch -q`, then `git -C <clone> show|grep|ls-tree
origin/<base>`. Its main clone is on whatever branch I last left it, so its files on disk are
not what's deployed or merged.

### D. Plans and briefs

Where plans, briefs and the epic's PRD/plan live: "Plans dir" in
`~/.claude/skills/plan-the-work/execution.md`.
