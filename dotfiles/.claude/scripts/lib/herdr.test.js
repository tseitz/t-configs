const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lockMatches, waitForIdeLock, ideLockFiles } = require('./herdr');

const made = [];
test.after(() => made.forEach(d => fs.rmSync(d, { recursive: true, force: true })));

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-test-'));
  made.push(dir);
  return dir;
}

function lockDir(locks) {
  const dir = tempDir();
  for (const [file, body] of Object.entries(locks)) {
    fs.writeFileSync(path.join(dir, file), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return dir;
}

test('a parent folder matches only when exact is false', () => {
  const lock = { workspaceFolders: ['/Users/me/Code/presentation'] };
  const target = '/Users/me/Code/presentation/repo';
  assert.strictEqual(lockMatches(lock, target, false), true);
  assert.strictEqual(lockMatches(lock, target, true), false);
});

test('the exact folder matches in both modes, compared canonically', () => {
  const dir = tempDir();
  const wt = path.join(dir, 'wt');
  assert.strictEqual(lockMatches({ workspaceFolders: [wt] }, wt, false), true);
  assert.strictEqual(lockMatches({ workspaceFolders: [fs.realpathSync.native(dir) + '/wt'] }, wt, true), true);
  assert.strictEqual(lockMatches({ workspaceFolders: [path.join(dir, 'wt2')] }, wt, true), false);
});

test('waitForIdeLock skips ignored lock files', () => {
  const target = '/tmp/some/worktree';
  const dir = lockDir({ 'old.lock': { workspaceFolders: [target] } });
  const ignore = ideLockFiles(dir);
  assert.deepStrictEqual([...ignore], ['old.lock']);
  assert.strictEqual(waitForIdeLock(target, 50, { dir }), true);
  assert.strictEqual(waitForIdeLock(target, 50, { dir, ignore }), false);
  fs.writeFileSync(path.join(dir, 'new.lock'), JSON.stringify({ workspaceFolders: [target] }));
  assert.strictEqual(waitForIdeLock(target, 50, { dir, ignore, exact: true }), true);
});

test('waitForIdeLock skips an unparseable lock and keeps looking', () => {
  const target = '/tmp/some/worktree';
  assert.strictEqual(waitForIdeLock(target, 50, { dir: lockDir({ 'a.lock': '{not json' }) }), false);
  const dir = lockDir({ 'a.lock': '{not json', 'b.lock': { workspaceFolders: [target] } });
  assert.strictEqual(waitForIdeLock(target, 50, { dir }), true);
});
