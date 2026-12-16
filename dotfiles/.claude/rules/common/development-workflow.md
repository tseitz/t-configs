# Development Workflow

> **This doc wins over any skill that disagrees with it.** Skills are tools invoked where this
> doc calls for one — never an auto-pilot.

## Tier everything to the task

Plan depth, execution mode, review depth, model and effort all scale with the task's size and
risk. A one-line fix gets no design doc, no subagent fleet and no two-stage review.

## Design and plan

- **Intent unclear → talk it through first**, with an approval gate before code. Trivial
  change: confirm intent in one sentence.
- **Anything past a one-liner → `pre-implementation-review`.** It owns the scout, the tiering,
  the plan doc and the critique. Inside the Matt Pocock chain (`/to-spec` → `/to-tickets` →
  `/to-plan` → `/implement`), `to-plan` replaces it. **Never both.**
- **Multi-session or multi-PR work → `blueprint`.**
- **Before dispatching any subagent to build, or executing a plan:** read
  `~/.claude/skills/pre-implementation-review/execution.md`. It holds the routing, model and
  parallel-safety rules. The one rule to hold without it: **pass `model: "sonnet"`
  when the brief is fully specified** — a subagent otherwise inherits the session model.

## Findings found mid-task — ask, never file

A real gap, defect or better approach found while building something else: bring it to me and
default to proposing a fix now. Never write it into a backlog, TODO file, tracker or issue
unless I say to defer it. Filing is a decision to defer, and it is mine to make.

Where a project's CLAUDE.md defines a tracker format, that governs an entry's shape **once I've
agreed to add one**.

## Review

- **`/code-review`** on the diff — one pass for most work.
- **Work repos: run `/team-pr-review` yourself** before pushing anything that will become a PR.
  Never paraphrase it inline as a substitute. Personal repos: `/code-review` is the whole gate.
- **`security-reviewer` is required** whenever the diff touches auth/authz, user input
  handling, database queries, file system operations, external API calls, crypto or payments —
  however small.
- **Verify before claiming done.** No "done" or "passing" without fresh command output, always.
- **Findings reach me as blocking / suggestion / nit / question.** Translate agent severities
  on the way out: CRITICAL and HIGH → blocking, MEDIUM → suggestion, LOW → nit. Something only
  I can answer is a question.
- **Secrets** come from env vars or a secret manager, validated at startup so a missing one
  fails loudly. **One may have been exposed → say so immediately and rotate it**; patching the
  leak is not enough.
- **3+ failed fixes → question the architecture**, don't keep patching.
- Incoming PR review comments → `receiving-pr-review`.

## Commit and finish

- **`commit` skill** for every commit.
- **PR creation** — `gh pr create --draft`. The body follows the **`pr-description`** skill —
  load it before writing any PR body. Never `mattpocock-skills:pr`.
- **Before opening a PR, run `/post-implementation-reflection` yourself**, in the session that
  did the work. Its Comments lens moves rationale out of the code and onto the PR; triaged cold
  it degrades into diff narration.

## Where work happens

### A. Directory: my primary clone, never a worktree unless I approve one

Ask **before** creating a worktree, with a line or two on why a branch won't do. Never create
one silently, as a "safety" default, or because a skill pulls one in — plan execution included.
**Never use Claude Code's own worktrees** (`claude --worktree`, `EnterWorktree`,
`isolation: 'worktree'`): they nest inside the repo.

Carve-out: worktrees my scripts make (`review-prs`, `pickup-ticket`, `receive-reviews`) need
no per-use approval. Once I approve one, the `worktree` skill has the location and tooling.

**After a worktree's branch merges, clean it up** with `~/.claude/scripts/worktree-prune.js <path>
--yes`. It checks for unsaved work itself and needs no approval.

### B. Branch: personal → default branch; work → feature branch

| Repo | Where I commit |
|---|---|
| **Personal** (e.g. `tseitz/t-configs`) | **directly on the default branch.** Don't branch, ask or offer. Commit and push. |
| **Work** (`NinthDecimal/*`, `ThinkNear/*`) | **a feature branch** off that repo's base. Never commit to the base. |

Tell them apart by the origin remote's org (`git remote get-url origin`), not the directory
name. Work bases vary — several are `develop`, MCM uses `development` — so confirm the base
before branching or opening a PR.

### C. Reading another repo: its base branch, never its working tree

A cross-repo check (a caller, a contract, a shared type) reads the other repo at
`origin/<base>`: `git -C <clone> fetch -q`, then `git -C <clone> show|grep|ls-tree
origin/<base>`. Its main clone is on whatever branch I last left it, so its files on disk are
not what's deployed or merged.

### D. Plans and briefs

Where plans, briefs and the epic's PRD/plan live: "Plans dir" in
`~/.claude/skills/pre-implementation-review/execution.md`.
