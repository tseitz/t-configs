# Work workflow

Injected at session start because this is a work repo. `rules/common/development-workflow.md`
still applies.

**The flow:** `set-the-table` → `pre-implementation-review` → implement → `/team-pr-review` →
`/post-implementation-reflection` → draft PR.

## Design and plan

- **Anything past a one-liner → `pre-implementation-review`.** It owns the scout, the tiering,
  the plan doc and the critique. Inside the Matt Pocock chain (`/to-spec` → `/to-tickets` →
  `/to-plan` → `/implement`), `to-plan` replaces it. **Never both.**
- **Multi-session or multi-PR work → `blueprint`.**
- **Before dispatching any subagent to build, or executing a plan:** read
  `~/.claude/skills/pre-implementation-review/execution.md`. It holds the routing, model and
  parallel-safety rules. The one rule to hold without it: **pass `model: "sonnet"`
  when the brief is fully specified** — a subagent otherwise inherits the session model.

## Review

**Run `/team-pr-review` yourself** before pushing anything that will become a PR. Never
paraphrase it inline as a substitute.

**Review comments on someone else's PR go into one pending review.** I read it and submit it in
the browser. Never post a comment on its own, and never submit the review. `hooks/work-pr-guard.js`
blocks both.

## Finish

- **Before opening a PR, run `/post-implementation-reflection` yourself**, in the session that
  did the work. Its Comments lens moves rationale out of the code and onto the PR; triaged cold
  it degrades into diff narration.
- **PR creation** — `gh pr create --draft`.

## pstack here

Single pstack skills are tools here (`/pstack:interrogate`, `/pstack:blast-radius`,
`/pstack:how`, `/pstack:why`). `/pstack:poteto-mode` is not the flow here: its PR, shipping,
autopilot and babysit playbooks open ready PRs, merge, and rebase.
