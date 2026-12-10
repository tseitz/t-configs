const test = require('node:test');
const assert = require('node:assert');
const { decide } = require('./pr-description-guard');

const denied = command => decide({ tool_input: { command } }) !== null;

test('denies gh pr create without the marker', () => {
  assert.ok(denied('gh pr create --draft --body-file /tmp/b.md'));
  assert.ok(denied('cd repo && gh pr create --fill'));
});

test('denies gh pr edit that writes a body, in any flag form', () => {
  assert.ok(denied('gh pr edit 12 --body-file b.md'));
  assert.ok(denied('gh pr edit 12 --body="x"'));
  assert.ok(denied('gh pr edit 12 -F b.md'));
});

test('allows once the marker prefixes gh', () => {
  assert.ok(!denied('PR_DESCRIPTION_SKILL=1 gh pr create --draft --body-file b.md'));
  assert.ok(!denied('cd x && PR_DESCRIPTION_SKILL=1 gh pr edit 3 --body-file b.md'));
});

test('a marker on another segment does not carry over', () => {
  assert.ok(denied('PR_DESCRIPTION_SKILL=1 true; gh pr create --fill'));
});

test('allows edits that leave the body alone, and other gh pr commands', () => {
  assert.ok(!denied('gh pr edit 12 --title "x" --add-label bug'));
  assert.ok(!denied('gh pr view 12 --json body'));
  assert.ok(!denied('gh pr checks'));
});

test('sees through global flags, paths, wrappers and aliases', () => {
  assert.ok(denied('gh -R o/r pr create --fill'));
  assert.ok(denied('/opt/homebrew/bin/gh pr create --fill'));
  assert.ok(denied('env X=1 gh pr new --fill'));
  assert.ok(denied('command gh pr edit 3 -Fb.md'));
  assert.ok(denied('PR_DESCRIPTION_SKILL=0 gh pr create --fill'));
});

test('ignores the text when it is only quoted, commented or in a heredoc', () => {
  assert.ok(!denied('echo "gh pr create --fill"'));
  assert.ok(!denied("git commit -m 'run gh pr create later'"));
  assert.ok(!denied('grep -n "gh pr edit" file # gh pr create'));
  assert.ok(!denied("cat <<'EOF' > n.md\ngh pr create --fill\nEOF\necho ok"));
});

test('scans after a heredoc ends', () => {
  assert.ok(denied("cat <<'EOF' > b.md\nbody\nEOF\ngh pr create --body-file b.md"));
});
