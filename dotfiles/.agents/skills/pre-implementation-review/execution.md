# Plan shape, routing and execution

Read before writing a plan's Tasks, and before dispatching any build subagent.

## Plan doc

- **One file**: `## Design` + `## Tasks` (plus the sections SKILL.md lists). Two docs only
  when one design anchors several plans across subsystems.
- **`<repo>/.claude/plans/`** — gitignored, never committed unless I ask to share one. Make
  sure it is gitignored.
- **Granularity follows the route.** `inline` tasks: intent-level — goal, files, approach,
  gotchas, verify; literal code only for a tricky spot. `delegate` tasks: prescriptive enough
  that a cold agent can't drift.
- **Every task** carries considerations / open questions and a route line:
  `Route: delegate | inline · Files: <paths> · After: <task ids or —>` (`· Effort: low |
  medium | high` optional). `Files` and `After` are what make parallel dispatch safe.

## Routing — per task, not per plan

`inline` only when the task:

- runs a **probe or live measurement** later tasks are written against
- carries an **open decision** or a **constant to tune** against real output
- is **data-loss, auth or money sensitive**
- needs a **live, one-shot or account-writing check** to prove it

Everything else is `delegate`. A task that can't be delegated without matching a bullet means
the plan is missing something — fix the plan. My approval of the plan approves its routes.

## Model and effort for a delegated task

- **Brief says exactly what to do** (files, pattern, verify) → `model: "sonnet"`.
- **Brief leaves design, review or tradeoffs open** → leave `model` unset; it stays on Opus.
- Set `effort` only to override: `low` mechanical, `high` delegated-but-hard.
- **Haiku** only for mechanical fan-out. **Fable** only when reasoning depth is the bottleneck.
- Subagents inherit the session model; downshifting is deliberate. Named agents pin their own
  model, so naming one is already a routing call.
- **Review quality comes from fresh context before a bigger model.** Delegate the review; upgrade
  the model only where a miss is expensive.

| Flow | Main thread | Cheaper model used via |
|---|---|---|
| `pre-implementation-review` | Opus, held | subagents take `delegate` tasks |
| `to-plan` hand-off | picked at next session start | all `delegate` → start on Sonnet; any `inline` → Opus, delegate the rest |

## Executing

- Work the plan in task order: `inline` yourself, `delegate` dispatched.
- **Brief** = plan path + task id + its `Files` + scoped verify command; tell it to read the
  plan's Design, Patterns to mirror and Critique first.
- **Parallel only when `After` is met and `Files` don't overlap.** One checkout, so subagents
  don't commit and run only scoped tests. After each batch: full Verify, read the diff, commit.
- **A delegated task fails** → read why, retry once with the fix in the brief; a second failure
  → take it inline.
- Parallel across tickets needs separate checkouts → a worktree → ask first.
