# Personal flow log

`date · flow · what happened · project`. One line each; newest last.
2026-12-17 · neither flow; scout→build→/code-review with security + spec subagents · spec subagent surfaced the pre-cutover legacy placement and the Monarch-sourced held_flat gap worth asking about · seitz-nest
2026-12-18 · neither (direct + subagent) · handed the 113-test fixture migration to an opus subagent with a no-source-edits rule; it stopped and reported 3 real source bugs instead of papering over them · seitz-nest
2026-12-19 · cursor/grok agent one-off PR (#152, ingest-x removal) · removal code correct, gate green first try; missed 6 stale refs, invented ADR numbers/claims, broke comment rules — needs AGENTS.md rules + grep-leftovers done-criterion · seitz-nest
2026-12-19 · Cursor cloud agent → Claude review · PR #154: agent made the gate green on a git-crypt-locked VM by swallowing UnicodeDecodeError in prod load_env; real cause was tests reading the live .env. Its own new "house rules" didn't include no-silent-swallow. Reproducing on a fresh `git clone` (locked .env) was the decisive check · seitz-nest
2026-12-20 · Grok research brief → plan-the-work (scout + Opus plan-critic) · critic caught 3 blocking issues in the Grok plan (import cycle, push ordering, feeds-first could kill the YouTube sweep); the scout fixed a drifted count · seitz-nest
