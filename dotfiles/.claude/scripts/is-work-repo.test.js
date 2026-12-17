const test = require('node:test');
const assert = require('node:assert');
const { spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, 'is-work-repo');

function repo(origin) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'is-work-repo-')));
  execFileSync('git', ['init', '-q', dir]);
  if (origin) execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin]);
  return dir;
}

function isWork(dir, env = {}) {
  const { T_WORK_FORCE, ...base } = process.env;
  return spawnSync(SCRIPT, [dir], { env: { ...base, ...env } }).status === 0;
}

test('a work org origin is work, over ssh and https, any case', () => {
  assert.ok(isWork(repo('git@github.com:NinthDecimal/mim-dashboard.git')));
  assert.ok(isWork(repo('https://github.com/thinknear/tn-poi-service')));
});

test('a personal origin, no origin, or no repo is not work', () => {
  assert.ok(!isWork(repo('git@github.com:tseitz/t-configs.git')));
  assert.ok(!isWork(repo('git@github.com:someone/NinthDecimal-fork.git')));
  assert.ok(!isWork(repo()));
  assert.ok(!isWork(fs.mkdtempSync(path.join(os.tmpdir(), 'not-a-repo-'))));
});

test('anything under the work root is work, even with no repo', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'home-')));
  const nested = path.join(home, 'Code', 'presentation', 'scratch');
  fs.mkdirSync(nested, { recursive: true });
  assert.ok(isWork(nested, { HOME: home }));
  assert.ok(!isWork(path.join(home, 'Code'), { HOME: home }));
});

test('--repo decides by owner, and fails loudly without one', () => {
  assert.equal(spawnSync(SCRIPT, ['--repo'], { env: process.env }).status, 2);
  assert.equal(spawnSync(SCRIPT, ['--repo', 'NinthDecimal/x']).status, 0);
  assert.equal(spawnSync(SCRIPT, ['--repo', 'github.com/ThinkNear/x']).status, 0);
  assert.equal(spawnSync(SCRIPT, ['--repo', 'tseitz/t-configs']).status, 1);
});

test('T_WORK_FORCE makes anything work', () => {
  assert.ok(isWork(repo('git@github.com:tseitz/t-configs.git'), { T_WORK_FORCE: '1' }));
});
