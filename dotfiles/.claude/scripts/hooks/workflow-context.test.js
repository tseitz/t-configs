const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HOOK = path.join(__dirname, 'workflow-context.js');
const WORKFLOWS = path.resolve(__dirname, '..', '..', 'workflows');

function repo(origin) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-context-')));
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin]);
  return dir;
}

function contextFor(cwd) {
  const { T_WORK_FORCE, ...env } = process.env;
  const out = execFileSync('node', [HOOK], { input: JSON.stringify({ hook_event_name: 'SessionStart', cwd }), env });
  return JSON.parse(out).hookSpecificOutput.additionalContext;
}

test('a work repo gets the work workflow', () => {
  const expected = fs.readFileSync(path.join(WORKFLOWS, 'work.md'), 'utf8');
  assert.equal(contextFor(repo('git@github.com:NinthDecimal/x.git')), expected);
});

test('any other repo gets the personal workflow', () => {
  const expected = fs.readFileSync(path.join(WORKFLOWS, 'personal.md'), 'utf8');
  assert.equal(contextFor(repo('git@github.com:tseitz/x.git')), expected);
});
