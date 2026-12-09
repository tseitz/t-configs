const test = require('node:test');
const assert = require('node:assert');
const { findTraps, decide } = require('./zsh-trap-guard');

const found = command => findTraps(command).map(t => t.found);

test('flags an unbraced modifier in a push refspec', () => {
  assert.deepStrictEqual(found('git push origin $H:refs/heads/main'), ['$H:r']);
});

test('flags a modifier inside double quotes', () => {
  assert.deepStrictEqual(found('node "$R:rspack.js"'), ['$R:r']);
});

test('flags a subscript and a positional modifier', () => {
  assert.deepStrictEqual(found('yq "$R[1]" $1:t'), ['$R[', '$1:t']);
});

test('braced forms pass, literal or intended', () => {
  assert.deepStrictEqual(found('echo ${H}:r ${H:r} ${R}[1] ${R[1]}'), []);
});

test('single quotes, escapes, ANSI-C strings and comments pass', () => {
  assert.deepStrictEqual(found("echo '$H:r' \\$H:r $'$H:r' # $H:r"), []);
});

test('a colon before a digit or another expansion passes', () => {
  assert.deepStrictEqual(found('curl http://$HOST:8080 http://$HOST:$PORT'), []);
});

test('a quoted heredoc body passes, and scanning resumes after it', () => {
  assert.deepStrictEqual(found("cat <<'EOF'\n$H:r\nEOF\necho ok"), []);
  assert.deepStrictEqual(found("cat <<'EOF'\n$H:r\nEOF\necho $X:t"), ['$X:t']);
});

test('an unquoted heredoc body is scanned, its single quotes are literal', () => {
  assert.deepStrictEqual(found("cat <<-EOF\n\tit's $H:r\n\tEOF"), ['$H:r']);
});

test('decide denies with the braced fixes, and stays silent on a clean command', () => {
  const out = decide({ tool_input: { command: 'git push origin $H:main' } });
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /\$\{H\}:m/);
  assert.strictEqual(decide({ tool_input: { command: 'git push origin "${H}:main"' } }), null);
});
