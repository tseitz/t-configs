const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { decide } = require('./shell-guard');

const run = (command, cwd = os.tmpdir()) => decide({ tool_input: { command }, cwd });
const reason = command => run(command)?.hookSpecificOutput.permissionDecisionReason ?? null;

test('denies reading /dev/stdin, the way a remote script hangs', () => {
  assert.match(reason('ssh host bash -s < /dev/stdin'), /no stdin/);
  assert.match(reason('cat /dev/fd/0 | jq .'), /no stdin/);
});

test('a heredoc or a pipe into bash -s passes', () => {
  assert.strictEqual(reason("ssh host bash -s <<'EOF'\necho hi\nEOF"), null);
  assert.strictEqual(reason('echo aGk= | base64 -d | ssh host bash -s'), null);
});

test('a quoted heredoc body is data, and the command after it is still checked', () => {
  assert.strictEqual(reason("git commit -F - <<'EOF'\nfix: a /dev/stdin read hangs\nEOF"), null);
  assert.strictEqual(reason("git commit -F - <<'EOF'\nfix: x\n\na /dev/stdin read hangs\nEOF"), null);
  assert.match(reason("cat <<'EOF'\n/dev/stdin\nEOF\ncat /dev/stdin"), /no stdin/);
  assert.match(reason('cat <<EOF\n$(cat /dev/stdin)\nEOF'), /no stdin/);
});

test('denies staging everything', () => {
  for (const c of ['git add -A', 'git add .', 'git add --all', 'git -C repo add -Av', 'git add ./ && git commit']) {
    assert.match(reason(c), /Name each path/, c);
  }
});

test('staging named paths passes', () => {
  for (const c of ['git add -- a.js b/c.ts', 'git add -u', 'git add .gitignore', 'git add -p src', "git commit -F - -- a <<'EOF'\ngit add -A\nEOF"]) {
    assert.strictEqual(reason(c), null, c);
  }
});

test('denies untrusting a directory, home included', () => {
  assert.match(reason('mise trust --untrust ~'), /directory \(~\)/);
  assert.match(reason('mise trust --untrust ${HOME}'), /directory/);
  assert.match(reason('cd /tmp && mise trust --untrust'), /directory \(\.\)/);
});

test('untrusting a file path, and plain trust, pass', () => {
  assert.strictEqual(reason('mise trust --untrust ~/nope/mise.toml'), null);
  assert.strictEqual(reason('mise trust ~'), null);
});
