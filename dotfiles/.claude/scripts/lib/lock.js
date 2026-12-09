const fs = require('fs');
const os = require('os');
const path = require('path');

const STATE_DIR = path.join(os.homedir(), '.local', 'state');
// A reused pid looks alive forever; no run takes this long.
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
// launchd-run.sh reads this as "skipped": exit 0, no .ok, so a stuck lock shows in --check.
const SKIPPED = 75;

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== 'ESRCH';
  }
}

function acquire(file) {
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      return { held: false };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    const pid = Number(fs.readFileSync(file, 'utf8').trim());
    const old = Date.now() - fs.statSync(file).mtimeMs > MAX_AGE_MS;
    if (attempt === 0 && (old || !(pid > 0 && isAlive(pid)))) {
      fs.rmSync(file, { force: true });
      continue;
    }
    return { held: true, pid };
  }
}

async function withLock(name, fn, dir = STATE_DIR) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.lock`);
  const { held, pid } = acquire(file);
  if (held) {
    console.log(`${name}: another run in progress (pid ${pid})`);
    process.exit(process.env.LAUNCHD_JOB ? SKIPPED : 3);
  }
  const release = () => fs.rmSync(file, { force: true });
  process.on('exit', release);
  try {
    return await fn();
  } finally {
    release();
    process.removeListener('exit', release);
  }
}

module.exports = { withLock, acquire, isAlive, SKIPPED };
