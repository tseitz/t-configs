---
name: tdd
description: Test-driven development — build new behaviour test-first, or pin a bug with a failing regression test before fixing it. Use when I ask for TDD, red-green, a failing or regression test, or when a bug has a cheap local test path.
---

# TDD

A wrapper: the method lives upstream, so updates there reach this skill. Read the upstream
skill, follow it, then apply **Changes** below. Resolve its relative links from its own
folder. Upstream file missing → say so and stop: the marketplace moved or was renamed.

Upstream: `~/.claude/plugins/marketplaces/mattpocock/skills/engineering/tdd/SKILL.md`

## Changes

- **A bug fix:** write the regression test first and watch it fail for the right reason, then
  fix. No cheap seam reaches the real bug → use the closest executable check (a script, a
  repro command) and say why. No new test beats a bad one.
- **Seams in a personal repo:** pick them yourself and state them; don't wait for my OK. In a
  work repo, confirm them first, as upstream says.
