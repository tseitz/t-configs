---
name: pr-description
description: My house rules for a pull request body. Use before writing or editing any PR description — gh pr create, gh pr edit --body, or drafting PR text for me. Replaces mattpocock-skills:pr; never use that one.
---

# PR Description

A short piece of prose a reviewer reads in under a minute: what changes and why, plus the calls they would push back on. If the repo has a PR template, these rules still win over its prompts for detail.

## Rules

- **Intent, not implementation.** "Consolidates the two report switches into one registry so CSV and JSON can't disagree" — not a tour of the classes.
- **Never enumerate the changes.** No per-file, per-rename or per-spec bullet lists. The diff shows them, and a list drifts in review.
- **Front-load the risk.** The one thing that can go wrong goes near the top.
- **Say each thing once.** A point lives in exactly one section.
- **Anchored to a line? It's an inline PR comment, not body text.** A caveat, a "look at this", a why-not-X.
- **No process narration.** No "updated after review", no tried-then-reverted, no suite output or pass counts.
- **A claim resting on data ships the data.** "Prod has three such columns" or "the probe matched" comes with its query and its output (with env and date), so a reviewer checks it instead of trusting it. A summary alone is a claim the reviewer has to re-run.
- **3–4 bullets per section, max** (a Before / after table is exempt). Small PR → one paragraph, no headings.

## Shape

Only these headings, in this order, and only the ones that earn it. Never an empty one.

```
<lead — no heading. What changes and why, 2–4 sentences.>

<optional visual — no heading. One fenced block showing the code's shape:
 a diff-fenced before/after sketch, a call tree, a state machine.
 Smallest view that lands the point; none for a change with no shape.>

## Key decisions
## On merge
## Where to start
## Before / after

<footer line: stack position, ticket link>
```

- **Key decisions** — only the calls a reviewer would push back on or reverse-engineer. Settled in the lead, or named there and argued here, never both.
- **On merge** — only when it isn't "goes live on the next deploy, nothing to coordinate". Earned by: ships dark behind a flag · needs a flag or config change · deploy order matters · a caller-visible contract or schema changes · a blocking migration · a **one-way door** (destructive migration or backfill, a contract consumers already use, data or notifications sent outside our systems). A one-way door opens the section, with what a revert leaves behind. Never write "None" — delete the heading.
- **Where to start** — a reading route as a short story: the file to open first and why, then 1–3 more stops and what each adds. Flag the stop to slow down on.
- **Before / after** — what changes for someone outside the code, then the proof.
  - Visible change → a screenshot pair. `gh` can't upload images: write `Before / after: screenshots to add` and tell me which two to take.
  - One output changes → that output before and after, in a `diff` block. Captured beats mocked; a mock keeps real field names and says it's a mock.
  - Several places change → a table, one row per place someone would look (log line, Sentry event, span): *where · before · after*. Group past ~6 rows.
  - Every "before" traces to captured output or the old code, never a guess.
  - Proof, red then green: the assertion that fails without the change and passes with it, by name. Only claim a red you ran (revert, re-run). At most two more checks that would sink the change; a manual check gets one line saying what it showed.

Ticket links, breaking changes and deploy dependencies always stay in.

## Formatting: one line per paragraph

GitHub turns every newline inside a paragraph into `<br>`. Write each paragraph as one unwrapped line; blank line between paragraphs. Real newlines only in lists, tables and code blocks. Check after posting:

```bash
gh api repos/{owner}/{repo}/pulls/{n} -H "Accept: application/vnd.github.html+json" --jq .body_html | grep -c '<br>'
```

More than the breaks you meant → re-join the paragraphs and `gh pr edit --body-file`. GitHub only: Jira and committed `.md` files wrap normally.

## Posting

Always `gh pr create --draft --body-file <file>`. A guard hook blocks `gh pr create` and body-writing `gh pr edit` until you have read this skill: rerun with `PR_DESCRIPTION_SKILL=1` in front of `gh`.
