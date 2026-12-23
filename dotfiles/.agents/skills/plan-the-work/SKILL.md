---
name: plan-the-work
description: Before building anything non-trivial — scout the code, size the task from what the scout found, plan at that size, then have the plan critiqued before any code is written. Takes a set-the-table brief as its input when one exists; the pre-implementation half of the pair with post-implementation-reflection. Use when starting a feature, a refactor, or a fix that isn't a one-liner, and whenever a plan exists that nobody has checked.
---

# Plan the Work

The *how*: the gate before code. `set-the-table` gathers the *what* and *why*; this turns them
into a checked plan. Its job is to catch a plan that will not survive contact with the
codebase — while changing it is still free.

Runs in four beats: **scout → tier → plan → critique**, then stops for approval.

Skip only for changes with no design decision in them: a typo, a version bump, a rename with
one call site. Auth, payments, a schema, or a public contract never qualify, regardless of size.

**A spec upstream? Use `to-plan` instead** — see Relationship to other tools. Never both.

**Already carries a `## Critique` section? The gate is done — do not re-run it.** A plan picked
up in a new session arrives with no memory of having been checked. Re-scouting
it wastes the work and, worse, lets the model re-argue its way to an approach that was already
rejected. Read the plan, honour its rejected findings, and build.

---

## Step 0 — Scout. Always. Bounded.

Note the time now — the `time-estimate` entry opened in Step 4 starts here, so scouting counts.

**A `<KEY>-brief.md` from `set-the-table` in the plans dir (`execution.md`)? Read it first,
and don't redo its work.**

- Its **Where it lands** and **Claims** answer questions 1 and 6, and its upstream reads answer
  7. Re-check only what moved: `git diff --stat <sha> origin/<base> -- <cited files>`, with the
  sha from its `Scouted:` line. Re-read a file that changed, and verify any claim still marked
  *unchecked*. No `Scouted:` line → treat its cites as unverified and check them.
- Its **Decided** section is approved intent. It goes into the Design as given, never
  re-argued. A decision the code now contradicts is put to me, like a drifted claim.
- Anything still under **Decisions to make** → ask me, all of it in one message, before
  planning. Don't plan around an open decision.
- Questions 2–5 are always this scout's.

No brief on a work ticket → run `ticket-context` (same section) and read the epic's PRD and
plan, then answer all seven.

**Do not skip this to save time, and do not let it become research.** The scout is the
measuring instrument for every decision below. Answer these from the code, citing `file:line`:

1. **Which files does this actually touch?** Not which the task named — which you found.
2. **Who calls them?** Every call site.
3. **What existing pattern should this mirror, and where does it live?** Is it applied
   consistently, or does each caller do it differently?
4. **What command will prove this worked?** Name it exactly.
5. **What do existing tests already assert** about the behaviour you're about to change?
6. **Working from a ticket? Which of its claims still hold?** Check each fact it states — a
   file, a behaviour, a count — against the base branch, and mark it holds or drifted. A
   ticket is read as instructions, so a drifted claim steers the plan unless it's caught here.
   A decision or scope item that no longer fits the code is mine to settle, not yours to
   re-decide — put it to me.
7. **Is anything upstream still open that could change the approach?** A linked spike, a
   "blocked by", or a sibling ticket rethinking the same data path or design. Writing it
   down as out of scope is not the same as asking. If one is open, put it to me as a
   decision — build now, or wait for it — before planning around it.

If you cannot answer these in a handful of reads, stop reading and record it as an unknown
rather than guessing. An expensive scout is itself a surprise — it is the last item in Step 1.

## Step 1 — Tier, from what the scout found

**Size is not the measure. Surprise is.** You cannot judge size before doing the work, and a
guess made now is made by the same model that is about to do the work.

Sort each surprise by what a miss costs.

**Scope surprises** — more work, but a miss is loud: a test, the compiler or a reviewer finds it.

- More call sites than expected
- The pattern to mirror doesn't exist, or isn't applied consistently
- You had to open a file the task never mentioned
- A ticket claim has drifted
- **The scout itself wasn't cheap** — that is the task telling you it isn't small

**Risk surprises** — a miss is quiet, or lands outside this repo before anyone sees it.

- The change crosses a boundary — repo, API contract, schema, persisted data, another service
- Existing tests assert behaviour this will change
- You can't name the verification command
- It touches auth, payments, or can lose data

**Zero surprises → SHORT. Scope only → FULL. Any risk surprise → DEEP.** State which you picked
and the surprise that decided it, in one line.

Torn between SHORT and FULL, go FULL — a wrong SHORT is the failure this skill exists to
prevent, and a wasted FULL costs one Sonnet subagent. DEEP needs a named risk surprise; a hunch
is FULL.

## Step 2 — Plan at that tier

**Read `execution.md` in this skill's folder first** — plan location, granularity per route,
the route line and the routing rule live there.

**SHORT** — a few sentences inline: what changes, where, and the verify command. No document.

**FULL and DEEP** — write `<slug>.md` in the plans dir (`execution.md` has where it is and how
to name it). Built from a brief → the line under the title is `Brief: <absolute path>`, so a
cold session finds the decisions behind the Design. Then these sections:

- **`## Design`** — the approved intent, and the mechanism at code level: which functions, types
  and seams change, and why each call was made.
- **`## Patterns to mirror`** — real snippets from this codebase the implementer should match.
  This is what lets the plan stay short: point at the pattern instead of transcribing it.
- **`## Tasks`** — grouped by file, in the order they must land, each with its considerations or
  open questions and its route line (`execution.md`).
- **`## Verify`** — the exact commands, plus anything they do not cover.
- **`## Critique`** — written in Step 4, not now. The assumptions Step 3 named, what was folded
  in, and **what was rejected and why**. This section is what tells a fresh session the gate
  already ran, so a plan without it gets re-scouted.

Carry the scout's citations into the Design. A step that names a file the scout never opened is
an assumption, and Step 3 will ask about it.

### Name symbols in the Tasks, not line numbers

**`file:line` belongs in the scout. `file:symbol` belongs in the Tasks.**

The scout is read once, before any edit, so a line number there is accurate and is the proof
you opened the file. The Tasks are read *during* editing — and the plan's own earlier tasks
move the lines its later tasks cite. A plan that says "extract `levels.py:86-89`" in task 1 and
"delete lines 238-248" in task 2 has invalidated itself by the time task 2 runs.

Write "`shortlist`'s truncation tail", not "`levels.py:86-89`". Symbols survive the edit;
directional is good enough.

## Step 3 — Critique the plan

**SHORT** — answer the core questions below inline, briefly.

**FULL** — dispatch the **`plan-critic` agent with `model: "sonnet"`**. Give it the plan, the
scout findings, and the core questions.

**DEEP** — the same, with `model` unset (the agent's own Opus) and every question.

`plan-critic` pins high effort; `general-purpose` would inherit the session's medium. Not
`Explore` — it locates code, it doesn't review it. Do not self-review a FULL or DEEP plan: the model that
wrote it will grade it "looks fine," which is the default failure mode, not a result.

Core questions, hardest first:

- **Claims vs. facts.** Which parts of this plan were verified in the scout, and which are
  assumed? Name every assumption explicitly. This is the highest-value question — most plans
  that half-work were written without opening enough code.
- **Is this the real problem?** Does the plan fix the cause, or the symptom that got reported?
  The recurring shape: patching the display layer when the cause is upstream, or adding a new
  path beside an existing mechanism that already covers the case.
- **How will we know it worked** — and how would we know it silently didn't?
- **Are the routes right?** A `delegate` task a cold agent could not finish from the plan alone,
  an `inline` task that matches none of `execution.md`'s inline reasons, or two tasks running in parallel that share
  a file.

DEEP adds the structure and blast-radius questions its surprises call for:

- **What else changes if this lands?** Callers, contracts, persisted data, permissions,
  performance, deploy ordering.
- **Is the seam right?** If it touches five files, is that because the split between them is
  wrong and one file would do?
- **What are we deliberately not doing, and why?**

Every finding cites `file:line` or a specific step of the plan. A question with no citation is
not a finding — answer "nothing to flag" and move on.

## Step 4 — Checkpoint, then hand off

**Stop. Present, and wait.** No code before approval.

Fold accepted findings into the plan and say what changed.

**On FULL and DEEP, write this down in the plan's `## Critique` section** — the assumptions Step 3
named, what was folded in, and what was rejected and why. A rejected finding held only in the
conversation dies with it, and the next session re-introduces the approach confidently, because
it looks like an improvement. Recording it is also what marks the gate as run.

**A finding can invalidate the tier, not just the plan.** A finding that names a surprise the
tier didn't count — a SHORT with extra call sites, a FULL that crosses a boundary — means it was
mis-tiered. Go back to Step 1 and redo it at the tier that surprise calls for. Folding a tier
finding into the lighter plan keeps the wrong ceremony.

**Once I approve, where the build runs depends on the tier:**

- **SHORT** — build inline, in this session. It has no plan file, so a clear would lose it.
- **FULL and DEEP** — a fresh session, so the build gets the window that scouting and planning
  filled. First write my call on each finding, and anything else the build needs that lives only
  in this conversation, into the plan. Under its title add
  `Execute per: ~/.claude/skills/plan-the-work/execution.md · Estimate: <id>`; the new session
  knows only what the plan tells it. Then print `Safe to /clear, then:` with the `execute` line
  below, and stop. Build here instead when I say so, or when the run is unattended.

Either way the main thread stays on Opus and spends the cheaper model through subagents, per
`execution.md`. Delegated tasks run cold too, with only the system prompt, CLAUDE.md and this plan.

**Every tier: open a `time-estimate` entry** (that skill's Open section) and put the range in the
handoff. Rejected plan → drop it.

The plans dir is gitignored and nothing will find the plan unless the invocation names it, so
print its absolute path and the split:

```
Plan: <plans dir>/<slug>.md
Build: fresh session after approval — delegate <ids>, inline <ids>
Estimate: <id> — session p50 <n>, p90 <n> (+ ship on work repos)
Start with: execute <plans dir>/<slug>.md
```

**Not `/implement`** — that reads a ticket, which this path doesn't produce.

---

## Output Format

**SHORT** — prose, not a form. The scout's answers with their citations, the tier and its
deciding surprise, the plan in a few sentences, the critique questions answered briefly, then
the handoff. Anything the code could not answer goes at the end as an open question for the user.

**FULL and DEEP** — the same beats as headed sections: `### Scout` (the answers, each
citing `file:line`, plus anything you could not determine, named as such) · `### Tier` ·
`### Plan` (path to the doc and a 3–5 bullet summary) · `### Critique` (one line per question
asked, each a finding with a citation or "nothing to flag") · `### Open questions for you` · the
handoff block.

The response's `### Critique` is what gets written into the plan's own `## Critique`
section once you have my call on each finding. Say it here, record it there.

Either way, stop for approval.

## Relationship to other tools

- **`set-the-table`** — the step before this one on a ticket. It gathers the ticket, epic,
  PRs and data, scouts where the work lands, and records my decisions in the brief. This skill
  reads the brief (Step 0) and owns everything from callers and patterns onward.
- **`to-plan`** — the same four beats for work that *does* have a spec upstream. It carries the
  spec's seam and slicing decisions by reference instead of re-deciding them, reuses one saved
  scout across a spec's tickets, and hands off to `/implement`. **Run one or the other, never
  both.** No spec → this skill.
- **`post-implementation-reflection`** — the other half of the pair. This one checks the plan
  before the code exists; that one checks the code after. Same cite-or-say-nothing
  rule.
- **`blueprint`** — for multi-session, multi-PR work. It has its own adversarial review gate;
  don't run both.
- **`/implement`** — chain-only. It reads a ticket, so it has nothing to read on this path, and
  its tail conflicts with the review and PR steps in `workflows/work.md`. Hand off per Step 4 instead.
