const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

delete process.env.T_WORK_FORCE;
const { decide } = require('./work-pr-guard');

function repo(origin) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'work-pr-guard-')));
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin]);
  return dir;
}

const work = repo('git@github.com:NinthDecimal/mim-dashboard.git');
const personal = repo('git@github.com:tseitz/t-configs.git');
const run = (command, cwd = work) => decide({ cwd, tool_input: { command } })?.hookSpecificOutput.permissionDecision ?? 'allow';

test('a work PR opened without --draft is denied', () => {
  assert.equal(run('gh pr create --title "x" --body-file /tmp/b'), 'deny');
  assert.equal(run('PR_DESCRIPTION_SKILL=1 gh pr create --fill'), 'deny');
});

test('a work draft PR, or any personal PR, is allowed', () => {
  assert.equal(run('gh pr create --draft --fill'), 'allow');
  assert.equal(run('gh pr create -d --fill'), 'allow');
  assert.equal(run('gh pr create --fill', personal), 'allow');
  assert.equal(run('gh pr merge 3 --squash', personal), 'allow');
});

test('marking a work PR ready is denied; back to draft is allowed', () => {
  assert.equal(run('gh pr ready 12'), 'deny');
  assert.equal(run('gh pr ready 12 --undo'), 'allow');
});

test('merging a work PR asks', () => {
  assert.equal(run('gh pr merge 12 --squash'), 'ask');
});

test('the repo comes from cd or --repo, not only the session cwd', () => {
  assert.equal(run(`cd ${work} && gh pr create --fill`, personal), 'deny');
  assert.equal(run('gh pr ready 5 -R NinthDecimal/mim-dashboard', personal), 'deny');
  assert.equal(run('gh --repo=ThinkNear/x pr merge 5', personal), 'ask');
  assert.equal(run('gh pr ready 5 -R tseitz/t-configs'), 'deny');
});

test('wrappers and a PR URL do not hide a work PR', () => {
  assert.equal(run('time gh pr create --fill'), 'deny');
  assert.equal(run('env -i gh pr create --fill'), 'deny');
  assert.equal(run('{ gh pr ready 3; }'), 'deny');
  assert.equal(run(`cd -- ${work} && gh pr create --fill`, personal), 'deny');
  assert.equal(run('gh pr merge https://github.com/NinthDecimal/mim-dashboard/pull/9', personal), 'ask');
  assert.equal(run('gh pr merge https://github.com/tseitz/t-configs/pull/9', personal), 'allow');
});

test('GH_REPO and flag values do not hide a work PR', () => {
  assert.equal(run('GH_REPO=NinthDecimal/x gh pr ready 3', personal), 'deny');
  assert.equal(run('export GH_REPO=ThinkNear/x; gh pr merge 3', personal), 'ask');
  assert.equal(run('gh pr create --title -d --fill'), 'deny');
  assert.equal(run('gh pr create --title x --draft=true'), 'allow');
});

test('any work repo in sight counts; a repo it cannot read asks', () => {
  assert.equal(run('export GH_REPO=NinthDecimal/x; unset GH_REPO; gh pr ready 3', personal), 'deny');
  assert.equal(run('GH_REPO=tseitz/x gh pr ready 3'), 'deny');
  assert.equal(run('gh pr ready 3 -R "$REPO"', personal), 'ask');
  assert.equal(run('gh pr create --recover -d --fill'), 'deny');
});

test('a broken guard asks instead of passing silently', () => {
  const out = execFileSync('node', [require.resolve('./work-pr-guard')], { input: 'not json' });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, 'ask');
});

test('other gh commands pass', () => {
  assert.equal(run('gh pr view 12'), 'allow');
  assert.equal(run('gh pr list --draft'), 'allow');
});
