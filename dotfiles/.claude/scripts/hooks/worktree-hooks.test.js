const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

function sh(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function hook(name, input) {
  return spawnSync('node', [path.join(__dirname, name)], { input: JSON.stringify(input), encoding: 'utf8' });
}

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-hooks-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clone = path.join(root, 'clone');
  sh(root, 'init', '-q', '-b', 'main', clone);
  sh(clone, 'config', 'user.email', 'me@example.com');
  sh(clone, 'config', 'user.name', 'Me');
  fs.writeFileSync(path.join(clone, '.gitignore'), '.env\n');
  fs.writeFileSync(path.join(clone, '.env'), 'A=1\n');
  sh(clone, 'add', '.gitignore');
  sh(clone, 'commit', '-q', '-m', 'init');
  fs.mkdirSync(path.join(clone, 'sub'));
  return { root, clone, home: path.join(root, 'clone.worktrees') };
}

test('create puts the worktree beside the clone, prints only its path, and reuses it', t => {
  const { clone, home } = fixture(t);
  const made = hook('worktree-create.js', { cwd: path.join(clone, 'sub'), name: 'Bold-Oak' });
  assert.strictEqual(made.status, 0, made.stderr);
  const dir = path.join(home, 'worktree-bold-oak');
  assert.strictEqual(made.stdout, `${dir}\n`);
  assert.strictEqual(sh(dir, 'branch', '--show-current'), 'worktree-Bold-Oak');
  assert.ok(fs.existsSync(path.join(dir, '.env')));
  const again = hook('worktree-create.js', { cwd: dir, name: 'Bold-Oak' });
  assert.strictEqual(again.stdout, `${dir}\n`);
});

test('create refuses an unsafe name or a folder git does not know', t => {
  const { clone, home } = fixture(t);
  for (const name of ['../x', 'a/b', '-x', '']) {
    assert.strictEqual(hook('worktree-create.js', { cwd: clone, name }).status, 1, name);
  }
  fs.mkdirSync(path.join(home, 'worktree-taken'), { recursive: true });
  assert.match(hook('worktree-create.js', { cwd: clone, name: 'taken' }).stderr, /isn't this session's worktree/);
});

test('a script-made worktree is never handed out or removed by the hooks', t => {
  const { clone, home } = fixture(t);
  const review = path.join(home, 'pr-7');
  sh(clone, 'worktree', 'add', '-q', '--detach', review);
  const ticket = path.join(home, 'worktree-x');
  sh(clone, 'worktree', 'add', '-q', '-b', 'feat/x', ticket);
  assert.strictEqual(hook('worktree-create.js', { cwd: clone, name: 'pr-7' }).stdout, `${path.join(home, 'worktree-pr-7')}\n`);
  assert.strictEqual(hook('worktree-create.js', { cwd: clone, name: 'x' }).status, 1);
  for (const dir of [review, ticket]) {
    assert.match(hook('worktree-remove.js', { worktree_path: dir }).stderr, /didn't make/);
    assert.ok(fs.existsSync(dir));
  }
});

test('a submodule, whose git dir lives in its parent, is refused', t => {
  const { root, clone } = fixture(t);
  const sub = path.join(root, 'sub');
  sh(root, 'clone', '-q', clone, sub);
  sh(clone, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'mod');
  const made = hook('worktree-create.js', { cwd: path.join(clone, 'mod'), name: 'a' });
  assert.strictEqual(made.status, 1);
  assert.match(made.stderr, /keeps its git dir elsewhere/);
});

test('remove takes a clean worktree and its empty folder, and keeps a dirty one', t => {
  const { clone, home } = fixture(t);
  const dir = hook('worktree-create.js', { cwd: clone, name: 'a' }).stdout.trim();
  const dirty = hook('worktree-create.js', { cwd: clone, name: 'b' }).stdout.trim();
  fs.writeFileSync(path.join(dirty, 'new.txt'), 'x');
  assert.strictEqual(hook('worktree-remove.js', { worktree_path: dir }).status, 0);
  assert.ok(!fs.existsSync(dir));
  assert.strictEqual(hook('worktree-remove.js', { worktree_path: dirty }).status, 1);
  assert.ok(fs.existsSync(dirty));
  fs.rmSync(path.join(dirty, 'new.txt'));
  assert.strictEqual(hook('worktree-remove.js', { worktree_path: dirty }).status, 0);
  assert.ok(!fs.existsSync(home));
  assert.ok(sh(clone, 'rev-parse', 'worktree-a'));
});

test('remove refuses a worktree outside the clone folder', t => {
  const { root, clone } = fixture(t);
  const other = path.join(root, 'elsewhere');
  sh(clone, 'worktree', 'add', '-q', '-b', 'x', other);
  assert.match(hook('worktree-remove.js', { worktree_path: other }).stderr, /not removing/);
  assert.ok(fs.existsSync(other));
});
