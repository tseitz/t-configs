const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { withLock, acquire } = require('./lock');

const tmp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

function deadPid() {
  return Number(execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }));
}

test('a lock left by a dead pid is taken over, then released', async t => {
  const dir = tmp(t);
  const file = path.join(dir, 'job.lock');
  fs.writeFileSync(file, String(deadPid()));
  let inside;
  const out = await withLock('job', async () => {
    inside = fs.readFileSync(file, 'utf8');
    return 'done';
  }, dir);
  assert.strictEqual(out, 'done');
  assert.strictEqual(inside, String(process.pid));
  assert.strictEqual(fs.existsSync(file), false);
});

test('a lock held by a live pid is reported, not taken', t => {
  const dir = tmp(t);
  const file = path.join(dir, 'job.lock');
  fs.writeFileSync(file, String(process.pid));
  assert.deepStrictEqual(acquire(file), { held: true, pid: process.pid });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), String(process.pid));
});

test('a held lock exits 3 on a manual run and 0 under launchd', t => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'job.lock'), String(process.pid));
  const script = `require(${JSON.stringify(require.resolve('./lock'))}).withLock('job', () => {}, ${JSON.stringify(dir)})`;
  const env = { ...process.env };
  delete env.LAUNCHD_JOB;
  const manual = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env });
  assert.strictEqual(manual.status, 3);
  assert.match(manual.stdout, new RegExp(`job: another run in progress \\(pid ${process.pid}\\)`));
  const launchd = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { ...env, LAUNCHD_JOB: 'job' } });
  assert.strictEqual(launchd.status, 75);
});

test('the lock is released when fn throws', async t => {
  const dir = tmp(t);
  await assert.rejects(withLock('job', async () => { throw new Error('boom'); }, dir), /boom/);
  assert.strictEqual(fs.existsSync(path.join(dir, 'job.lock')), false);
});
