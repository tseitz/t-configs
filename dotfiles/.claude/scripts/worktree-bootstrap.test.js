const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

function sh(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-boot-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  const clone = path.join(workspace, 'app');
  sh(root, 'init', '-q', workspace);
  fs.writeFileSync(path.join(workspace, 'package.json'), '{}');
  sh(workspace, 'init', '-q', '-b', 'main', 'app');
  sh(clone, '-c', 'user.email=me@example.com', '-c', 'user.name=Me', 'commit', '-q', '--allow-empty', '-m', 'init');
  const wt = path.join(workspace, 'app.worktrees', 'feat');
  sh(clone, 'worktree', 'add', '-q', '-b', 'feat', wt);
  const run = (args = [], cwd = wt, env = {}) =>
    spawnSync(path.join(__dirname, 'worktree-bootstrap.sh'), args, { cwd, encoding: 'utf8', env: { ...process.env, HOME: root, ...env } });
  return { root, clone, wt, run };
}

test('a parent clone root may configure installs; the shared .worktrees folder may not', t => {
  const { wt, run } = fixture(t);
  const ok = run();
  assert.strictEqual(ok.status, 0, ok.stderr + ok.stdout);
  fs.writeFileSync(path.join(path.dirname(wt), '.npmrc'), '');
  const refused = run();
  assert.strictEqual(refused.status, 1);
  assert.match(refused.stderr + refused.stdout, /app\.worktrees\/\.npmrc would configure this install/);
});

test('--deps-only trusts a gitignored mise.local.toml already in the main clone', t => {
  const { root, clone, run } = fixture(t);
  const bin = path.join(root, 'bin');
  const log = path.join(root, 'mise.log');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'mise'), `#!/bin/sh\necho "$*" >> '${log}'\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(clone, '.gitignore'), 'mise.local.toml\n');
  fs.writeFileSync(path.join(clone, 'mise.local.toml'), '');
  const r = run(['--deps-only', '--skip-install'], clone, { PATH: `${bin}:${process.env.PATH}` });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(fs.readFileSync(log, 'utf8'), new RegExp(`trust --quiet ${clone}/mise\\.local\\.toml`));
});
