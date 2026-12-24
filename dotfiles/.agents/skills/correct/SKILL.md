---
name: correct
description: Turn a rule agents keep breaking into a check that stops them — a deny or ask rule, a hook, an install.sh check or a test — and keep prose for judgment calls only. Use when I correct you for a repeat mistake, when a friction-log entry recurs, or when I type /correct.
---

# Correct

A wrapper: the method lives upstream, so updates there reach this skill. Read the upstream
skill, follow it, then apply **Changes** below. Resolve its relative links from its own
folder. Upstream file missing → say so and stop: the marketplace moved or was renamed.

Upstream: `~/.claude/plugins/marketplaces/cursor-plugins/harness/pstack/claude-code/skills/correct/SKILL.md`

## Changes

- **Where the mistakes are.** Besides the repo's history, read `~/Code/friction.md` and the
  corrections I gave in this session. A class counts once it has happened twice; a correction I
  call a repeat counts on its own.
- **Where the fix goes.** A mistake against my global rules is fixed in `~/t-configs`, not in
  the project. A project's own mistake is fixed in that project.
- **The levels, in my setup**, highest first. Take the first that works:
  1. **Remove the option**: `permissions.deny` in `dotfiles/.claude/settings.base.json`, or
     change the design so the wrong thing has nowhere to happen.
  2. **Ask first**: `permissions.ask`.
  3. **A hook** in `dotfiles/.claude/scripts/hooks/` whose message names the right way. Match
     `work-pr-guard.js` and `pr-description-guard.js`.
  4. **A warning at session start**: a check in `install.sh --check`.
  5. **A test** of the behaviour.
  6. **Prose**, only for a judgment call. Nothing fails when it is skipped.
- **Prove it.** Each hook or check gets a `node:test` file beside it, with the real past
  mistake as a case that it must block. A permissions entry can't be tested here: say so.
- **New settings entries reach this machine** through `./install.sh --sync-lists`. Run it.
- **The rule table** lives in `~/t-configs/docs/claude-config.md` under "Rules and what enforces them".
  Update it in the same commit. A rule whose row says "prose" and that broke again is a repeat:
  move it up a level now.
