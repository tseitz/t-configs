---
name: draftmux
description: Hand a GitHub, Slack or email message off to the Draftmux app for polishing, or read the polished draft back. Run /draftmux with what to write (a PR description, issue or PR comment, commit message, Slack message or email), or with "done" and what to do with the finished draft.
disable-model-invocation: true
argument-hint: "[what to write | done, what to do with it]"
---

!`draftmux skill`

If the line above is a command rather than the Draftmux instructions, run
`draftmux skill` and follow what it prints. If it fails, report the error to
the user and stop.

Every draft is in Tegan's voice. Before a hand-off, load the `my-voice` skill
in this session, so the conversation Draftmux's agent continues already holds
it. A summary hand-off starts without that history: put "Write in Tegan's
voice: load the my-voice skill" in the summary.
