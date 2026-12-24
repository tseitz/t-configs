# Coding Style

- **Return new objects rather than mutating**, unless the language's idiom says otherwise (Go pointer
  receivers, for one). Match the surrounding code.
- **Many small files over few large ones:** 200-400 lines typical, 800 max, organized by feature, not
  by type.
- **Never silently swallow an error.** A `catch` that logs and continues, or a fallback that hides a
  real failure, is the shape to avoid. Surface it.

## Comments — default to none

Each one has to pass this, as you write it:

> **Would deleting this let a future change be silently wrong?**

**Yes:** an invariant a cleanup would break · a workaround for a library bug · why a
redundant-looking check is load-bearing · why two similar things are deliberately not shared · a
non-obvious unit, bound or ordering requirement.

**No:** restating the line · narrating a rename · a header over a self-evident block · a docstring
repeating the signature · anything longer than the code it describes.

- **Trap, not story.** A trap stops a future editor doing something, and stays. How the code got here
  goes on the PR.
- **Name only what this repo can check:** a symbol here, a wire field, a public endpoint. Never
  another service's constant, a line number, a version, or a copied list. Describe the behaviour you
  can observe instead.
- **Prefer a test or a type** where one can say it. "These must stay in sync" usually means it should
  be one definition.
- **Count the density, don't estimate it.** The budget is the comment count of the file and its
  siblings; a new file gets the directory median, often zero:
  `for f in <dir>/*.<ext>; do echo "$(grep -cE '^\s*(//|#)' "$f") $f"; done | sort -rn`
- **Terse and plain.** Say why, in fragments if they land. No cleverness; spell out an acronym on
  first use.
- **Leave existing comments alone** unless you're already changing that code.

This covers docstrings, module headers and TODOs too. PR-time triage is the
`post-implementation-reflection` skill's Comments lens.
