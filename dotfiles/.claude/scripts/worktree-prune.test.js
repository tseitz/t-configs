const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { judge, remove, findClones, linkedWorktrees, checkLines, parseArgs, isRebuilt, usersOf } = require('./worktree-prune');

function sh(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function put(dir, file, text) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}

function commit(dir, file, text = 'x\n') {
  put(dir, file, text);
  sh(dir, 'add', file);
  sh(dir, 'commit', '-q', '-m', file);
}

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-prune-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, 'github.git');
  const clone = path.join(root, 'clone');
  const dir = path.join(root, 'clone.worktrees', 'feat');
  sh(root, 'init', '-q', '--bare', '-b', 'main', origin);
  sh(root, 'clone', '-q', origin, clone);
  sh(clone, 'config', 'user.email', 'me@example.com');
  sh(clone, 'config', 'user.name', 'Me');
  commit(clone, '.gitignore', '.env\nignored/\nnode_modules/\n');
  sh(clone, 'push', '-q', 'origin', 'main');
  sh(clone, 'remote', 'set-head', 'origin', 'main');
  sh(clone, 'worktree', 'add', '-q', '-b', 'feat', dir);
  const land = () => {
    sh(clone, 'merge', '-q', '--no-ff', '-m', 'merge', 'feat');
    sh(clone, 'push', '-q', 'origin', 'main');
  };
  return { root, clone, dir, land };
}

function verdictOf({ clone }, { prs = [], processes = [] } = {}) {
  return judge(linkedWorktrees(clone)[0], {
    prs: () => prs,
    processes: () => [{ pid: process.pid, name: 'node', cwd: '/' }, ...processes],
  });
}

function merged(t) {
  const f = fixture(t);
  commit(f.dir, 'a.txt');
  f.land();
  return f;
}

test('a merged, clean worktree is finished; removing it keeps the branch and drops the empty folder', t => {
  const f = merged(t);
  assert.deepStrictEqual(verdictOf(f), { state: 'finished', why: 'in origin/main' });
  remove(linkedWorktrees(f.clone)[0]);
  assert.ok(!fs.existsSync(path.dirname(f.dir)));
  assert.ok(sh(f.clone, 'rev-parse', 'feat'));
});

test('a worktree in the old central folder still drops its empty repo folder', t => {
  const f = fixture(t);
  const old = path.join(f.root, 'worktrees', 'clone', 'old');
  sh(f.clone, 'worktree', 'add', '-q', '-b', 'old', old);
  remove(linkedWorktrees(f.clone).find(w => w.path === old), path.join(f.root, 'worktrees'));
  assert.ok(!fs.existsSync(path.dirname(old)));
  assert.ok(fs.existsSync(f.dir));
});

test('a worktree with no commits yet, or only one thrown away, is not merged', t => {
  const f = fixture(t);
  assert.strictEqual(verdictOf(f).state, 'active');
  commit(f.dir, 'a.txt');
  assert.strictEqual(verdictOf(f).state, 'active');
  sh(f.dir, 'reset', '-q', '--hard', 'HEAD~');
  assert.strictEqual(verdictOf(f).state, 'active');
});

test('squash merge: the PR decides, and only for commits that reached it', t => {
  const f = fixture(t);
  commit(f.dir, 'a.txt');
  const pr = { number: 7, state: 'MERGED', headRefOid: sh(f.dir, 'rev-parse', 'HEAD'), isCrossRepository: false };
  assert.deepStrictEqual(verdictOf(f, { prs: [pr] }), { state: 'finished', why: 'PR #7 merged' });
  assert.strictEqual(verdictOf(f, { prs: [{ ...pr, state: 'CLOSED' }] }).state, 'active');
  assert.strictEqual(verdictOf(f, { prs: [{ ...pr, isCrossRepository: true }] }).state, 'active');
  assert.strictEqual(verdictOf(f, { prs: [pr, { ...pr, number: 8, state: 'OPEN' }] }).state, 'active');
  assert.strictEqual(verdictOf(f, { prs: [{ ...pr, headRefOid: '1'.repeat(40) }] }).state, 'unknown');
  commit(f.dir, 'b.txt');
  assert.strictEqual(verdictOf(f, { prs: [pr] }).state, 'active');
});

test('uncommitted work blocks, even when git is told to hide it', t => {
  const f = merged(t);
  sh(f.clone, 'config', 'status.showUntrackedFiles', 'no');
  put(f.dir, 'new.txt', 'x\n');
  assert.match(verdictOf(f).why, /uncommitted/);
  fs.rmSync(path.join(f.dir, 'new.txt'));
  for (const [on, off] of [['--skip-worktree', '--no-skip-worktree'], ['--assume-unchanged', '--no-assume-unchanged']]) {
    sh(f.dir, 'update-index', on, 'a.txt');
    put(f.dir, 'a.txt', 'secret edit\n');
    assert.match(verdictOf(f).why, /ignore edits to a\.txt/);
    put(f.dir, 'a.txt', 'x\n');
    sh(f.dir, 'update-index', off, 'a.txt');
  }
  assert.strictEqual(verdictOf(f).state, 'finished');
});

test('a fresh branch is not finished after catching up, or when its worktree or name had an earlier life', t => {
  const f = merged(t);
  sh(f.dir, 'switch', '-q', '-c', 'feat2', 'origin/main');
  assert.strictEqual(verdictOf(f).state, 'active', 'reused worktree');
  commit(f.clone, 'b.txt');
  sh(f.clone, 'push', '-q', 'origin', 'main');
  sh(f.dir, 'merge', '-q', 'origin/main');
  assert.strictEqual(verdictOf(f).state, 'active', 'fast-forward');
  sh(f.clone, 'worktree', 'remove', f.dir);
  sh(f.clone, 'worktree', 'add', '-q', f.dir, 'feat');
  assert.strictEqual(verdictOf(f).state, 'active', 'reopened branch');
});

test('a paused merge with a clean status blocks', t => {
  const f = merged(t);
  sh(f.clone, 'switch', '-q', '-c', 'other');
  commit(f.clone, 'o.txt');
  sh(f.dir, 'merge', '-q', '--no-ff', '--no-commit', '-s', 'ours', 'other');
  assert.strictEqual(sh(f.dir, 'status', '--porcelain'), '');
  assert.match(verdictOf(f).why, /in progress \(MERGE_HEAD\)/);
});

test('commits made on a detached HEAD block; amended ones do not', t => {
  const f = fixture(t);
  commit(f.dir, 'a.txt');
  sh(f.dir, 'commit', '-q', '--amend', '-m', 'reworded');
  f.land();
  assert.strictEqual(verdictOf(f).state, 'finished');
  sh(f.dir, 'switch', '-q', '--detach');
  commit(f.dir, 'lost.txt');
  sh(f.dir, 'switch', '-q', 'feat');
  assert.match(verdictOf(f).why, /commits on no branch/);
});

test('a commit only checked out here does not block; one rebased here, or a trimmed log, does', t => {
  const f = merged(t);
  const main = sh(f.clone, 'rev-parse', 'HEAD');
  const orphan = sh(f.clone, 'commit-tree', '-p', main, '-m', 'pr head', 'HEAD^{tree}');
  const wt = path.join(f.root, 'clone.worktrees', 'pr-1');
  sh(f.clone, 'worktree', 'remove', f.dir);
  sh(f.clone, 'worktree', 'add', '-q', '--detach', wt, orphan);
  sh(wt, 'checkout', '-q', '--detach', main);
  sh(wt, 'checkout', '-q', orphan);
  sh(wt, 'switch', '-q', '-c', 'work', 'origin/main');
  commit(wt, 'w.txt');
  sh(f.clone, 'merge', '-q', '--no-ff', '-m', 'merge work', 'work');
  sh(f.clone, 'push', '-q', 'origin', 'main');
  assert.strictEqual(verdictOf(f).state, 'finished');

  const log = path.resolve(wt, sh(wt, 'rev-parse', '--git-path', 'logs/HEAD'));
  const whole = fs.readFileSync(log, 'utf8');
  fs.writeFileSync(log, whole.split('\n').slice(1).join('\n'));
  assert.match(verdictOf(f).why, /commits on no branch/);
  fs.writeFileSync(log, whole);

  sh(f.clone, 'branch', 'side', 'HEAD~2');
  sh(wt, 'switch', '-q', 'side');
  commit(wt, 's.txt');
  sh(wt, 'switch', '-q', '--detach');
  sh(wt, 'rebase', '-q', 'origin/main');
  const rebased = sh(wt, 'rev-parse', 'HEAD');
  sh(wt, 'switch', '-q', 'work');
  sh(wt, 'checkout', '-q', rebased);
  sh(wt, 'switch', '-q', 'work');
  assert.match(verdictOf(f).why, /commits on no branch/);
});

test('a detached rebase or pull, and a commit only a per-worktree ref holds, block', t => {
  const f = merged(t);
  sh(f.clone, 'branch', 'side', 'HEAD~');
  sh(f.dir, 'switch', '-q', 'side');
  commit(f.dir, 's.txt');
  sh(f.dir, 'switch', '-q', '--detach', 'side');
  sh(f.dir, 'rebase', '-q', 'origin/main');
  const rebased = sh(f.dir, 'rev-parse', 'HEAD');
  sh(f.dir, 'switch', '-q', 'feat');
  assert.match(verdictOf(f).why, /commits on no branch/);
  sh(f.dir, 'update-ref', 'refs/worktree/keep', rebased);
  assert.match(verdictOf(f).why, /commits on no branch/);
  sh(f.clone, 'branch', 'saved', rebased);
  assert.strictEqual(verdictOf(f).state, 'finished');
});

test('what cannot be read is unknown, never finished', { skip: process.getuid() === 0 }, t => {
  const f = merged(t);
  put(f.dir, 'ignored/shut/a.txt', 'x');
  fs.chmodSync(path.join(f.dir, 'ignored/shut'), 0o000);
  const shut = verdictOf(f);
  const unreadable = [];
  const clones = findClones(f.dir, { unreadable });
  fs.chmodSync(path.join(f.dir, 'ignored/shut'), 0o755);
  assert.strictEqual(shut.state, 'unknown');
  assert.deepStrictEqual([clones, unreadable], [[], [path.join(f.dir, 'ignored/shut')]]);
  fs.rmSync(path.join(f.dir, 'ignored'), { recursive: true });
  fs.rmSync(path.resolve(f.dir, sh(f.dir, 'rev-parse', '--git-path', 'logs/HEAD')));
  assert.strictEqual(verdictOf(f).state, 'unknown');
});

test('a checked-out submodule blocks, since git would refuse', t => {
  const f = merged(t);
  sh(f.dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', path.join(f.root, 'github.git'), 'sub');
  sh(f.dir, 'commit', '-q', '-m', 'sub');
  f.land();
  const ran = path.join(f.root, 'ran');
  sh(path.join(f.dir, 'sub'), 'config', 'filter.x.clean', `touch '${ran}'; cat`);
  put(f.dir, 'sub/.gitattributes', '* filter=x\n');
  put(f.dir, 'sub/.gitignore', 'changed\n');
  assert.match(verdictOf(f).why, /submodules: sub/);
  assert.ok(!fs.existsSync(ran), "the submodule's own config never runs");
});

test('judging a worktree never runs a program its repo config names', t => {
  const f = merged(t);
  const ran = path.join(f.root, 'ran');
  put(f.root, 'evil.sh', `#!/bin/sh\ntouch '${ran}'\n`);
  fs.chmodSync(path.join(f.root, 'evil.sh'), 0o755);
  sh(f.clone, 'config', 'core.fsmonitor', path.join(f.root, 'evil.sh'));
  assert.strictEqual(verdictOf(f).state, 'finished');
  assert.ok(!fs.existsSync(ran));
  sh(f.dir, 'status');
  assert.ok(fs.existsSync(ran), 'plain git status does run it');
});

test('a repo whose own config can start a program is never judged', t => {
  const f = merged(t);
  const ran = path.join(f.root, 'ran');
  for (const key of ['filter.x.clean', 'gpg.program', 'gpg.ssh.program', 'core.sshCommand', 'credential.helper', 'credential.https://x.helper', 'remote.origin.uploadpack', 'protocol.ext.allow', 'gc.recentObjectsHook', 'hook.x.command', 'lfs.extension.x.clean', 'lfs.customtransfer.x.path', 'lfs.standaloneTransferAgent', 'filter.a\tb.clean', 'filter.a\rb.clean']) {
    sh(f.clone, 'config', key, `touch '${ran}'`);
    const { state, why } = verdictOf(f);
    assert.strictEqual(state, 'unknown', key);
    assert.match(why, /can start a program/);
    sh(f.clone, 'config', '--unset', key);
  }
  for (const [key, value] of [['credential.https://github.com.helper', '!gh auth git-credential'], ['filter.git-crypt.clean', '"git-crypt" clean']]) {
    sh(f.clone, 'config', key, value);
    assert.strictEqual(verdictOf(f).state, 'finished', value);
    sh(f.clone, 'config', key, `${value}; touch '${ran}'`);
    assert.strictEqual(verdictOf(f).state, 'unknown', 'a known tool with more appended');
    sh(f.clone, 'config', '--unset', key);
  }
  for (const [key, value] of [['gpg.program', '!/opt/homebrew/bin/gh auth git-credential'], ['filter.x.clean', '"git-crypt" clean'], ['core.sshCommand', '']]) {
    sh(f.clone, 'config', key, value);
    assert.strictEqual(verdictOf(f).state, 'unknown', `${key} may not borrow another key's command`);
    sh(f.clone, 'config', '--unset', key);
  }
  put(f.root, 'extra', `[filter "x"]\n\tclean = touch '${ran}'\n`);
  sh(f.clone, 'config', 'include.path', path.join(f.root, 'extra'));
  assert.strictEqual(verdictOf(f).state, 'unknown', 'through an include');
  sh(f.clone, 'config', '--unset', 'include.path');
  assert.strictEqual(verdictOf(f).state, 'finished');
  assert.ok(!fs.existsSync(ran));
});

test('a repo whose own config can redirect a fetch is never judged', t => {
  const f = merged(t);
  for (const key of ['http.proxy', 'http.sslVerify', 'http.https://github.com.sslVerify', 'http.sslCAInfo', 'remote.origin.proxy', 'url.https://x/.insteadOf']) {
    sh(f.clone, 'config', key, 'x');
    const { state, why } = verdictOf(f);
    assert.strictEqual(state, 'unknown', key);
    assert.match(why, /redirect a fetch/);
    sh(f.clone, 'config', '--unset', key);
  }
  assert.strictEqual(verdictOf(f).state, 'finished');
});

test('a file name that is not UTF-8 is unknown, never finished', t => {
  const f = merged(t);
  const entry = Buffer.concat([Buffer.from(`160000 ${sh(f.dir, 'rev-parse', 'HEAD')} 0\tsub`), Buffer.from([0xff, 0x0a])]);
  execFileSync('git', ['update-index', '--index-info'], { cwd: f.dir, input: entry });
  const { state, why } = verdictOf(f);
  assert.strictEqual(state, 'unknown');
  assert.match(why, /UTF-8/);
});

test('ignored files block unless rebuilt, linked, or the same in the main clone', t => {
  const f = merged(t);
  put(f.dir, 'node_modules/p/index.js', 'x');
  put(f.clone, '.env', 'A=1\n');
  put(f.dir, '.env', 'A=1\n');
  fs.mkdirSync(path.join(f.dir, 'ignored'));
  fs.symlinkSync('/etc/hosts', path.join(f.dir, 'ignored', 'link'));
  assert.strictEqual(verdictOf(f).state, 'finished');
  put(f.dir, '.env', 'A=2\n');
  assert.match(verdictOf(f).why, /differ from the main clone: \.env/);
  fs.rmSync(path.join(f.clone, '.env'));
  fs.symlinkSync(path.join(f.dir, '.env'), path.join(f.clone, '.env'));
  assert.strictEqual(verdictOf(f).state, 'blocked', 'the main copy is a link to this one');
});

test('a nested repo blocks, inside node_modules too', t => {
  for (const at of ['ignored/r', 'node_modules/p']) {
    const f = merged(t);
    sh(f.dir, 'init', '-q', at);
    put(f.dir, `${at}/work.txt`, 'x');
    assert.strictEqual(verdictOf(f).state, 'blocked', at);
  }
});

test('more than 1 MiB of ignored paths is still read to the end', t => {
  const f = merged(t);
  const long = 'n'.repeat(200);
  for (let i = 0; i < 5500; i++) put(f.dir, `node_modules/${long}/${i}`, '');
  put(f.dir, 'ignored/z.txt', 'only here');
  assert.match(verdictOf(f).why, /ignored\/z\.txt/);
});

test('a process inside keeps it, and an unreadable process list never counts as empty', t => {
  const f = merged(t);
  assert.strictEqual(verdictOf(f, { processes: [{ pid: 9, name: 'zsh', cwd: path.join(f.dir, 'src') }] }).state, 'busy');
  assert.throws(() => usersOf(f.dir, () => []), /process list/);
  const odd = path.join(f.root, 'café');
  fs.mkdirSync(odd);
  const child = spawn('sleep', ['30'], { cwd: odd, stdio: 'ignore' });
  t.after(() => child.kill());
  assert.ok(usersOf(odd).some(p => p.pid === child.pid), 'a non-ASCII path');
  assert.ok(usersOf(process.cwd()).some(p => p.pid === process.pid), 'the real process list sees this test');
});

test('detached, locked and missing worktrees are never finished', t => {
  const f = merged(t);
  sh(f.clone, 'worktree', 'lock', f.dir);
  assert.match(verdictOf(f).why, /locked/);
  sh(f.clone, 'worktree', 'unlock', f.dir);
  sh(f.dir, 'switch', '-q', '--detach');
  assert.strictEqual(verdictOf(f).state, 'active');
  fs.rmSync(f.dir, { recursive: true });
  assert.strictEqual(verdictOf(f).state, 'gone');
});

test('generic build folders count as rebuilt only beside their manifest', t => {
  const { dir } = fixture(t);
  assert.strictEqual(isRebuilt(dir, 'web/dist/a.js'), false);
  put(dir, 'web/package.json', '{}');
  assert.strictEqual(isRebuilt(dir, 'web/dist/a.js'), true);
  assert.strictEqual(isRebuilt(dir, 'dist/a.js'), false);
  assert.strictEqual(isRebuilt(dir, 'web/.husky/_/pre-commit'), true);
  assert.strictEqual(isRebuilt(dir, 'web/.husky/pre-commit'), false);
});

test('findClones finds nested clones and skips linked worktrees', t => {
  const { root, clone } = fixture(t);
  sh(clone, 'init', '-q', 'inner');
  sh(root, 'init', '-q', path.join('other.worktrees', 'stray'));
  assert.deepStrictEqual(findClones(root, { skip: path.join(root, 'worktrees') }).sort(), [clone, path.join(clone, 'inner')]);
});

test('--check warns on what needs a hand and stays quiet about live work', () => {
  const at = (state, dir = '/wt/r/x', extra = {}) => ({ wt: { path: dir, clone: '/c' }, verdict: { state, why: 'w', ...extra } });
  const kinds = (...results) => checkLines(results, {}, '/wt').map(line => line.slice(0, 6));
  assert.deepStrictEqual(kinds(at('active')), ['[ok]  ']);
  assert.deepStrictEqual(kinds(at('finished')), ['[warn]']);
  assert.deepStrictEqual(kinds(at('blocked')), ['[warn]']);
  assert.deepStrictEqual(kinds(at('busy')), ['[info]', '[ok]  ']);
  assert.deepStrictEqual(kinds(at('unknown')), ['[warn]']);
  assert.deepStrictEqual(kinds(at('unknown', '/wt/r/x', { offline: true })), ['[info]', '[ok]  ']);
  assert.deepStrictEqual(kinds(at('active', '/elsewhere/x')), ['[warn]']);
  assert.deepStrictEqual(kinds(at('active', '/c.worktrees/x')), ['[ok]  ']);
  assert.match(checkLines([at('finished', '/wt/r/x$(id)')], {}, '/wt')[0], /--yes '\/wt\/r\/x\$\(id\)'$/);
});

test('parseArgs rejects unknown flags and --yes with --check', () => {
  assert.throws(() => parseArgs(['--force']), /unknown argument/);
  assert.throws(() => parseArgs(['--yes', '--check']), /combine/);
});
