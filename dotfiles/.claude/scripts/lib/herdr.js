const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const HOME = os.homedir();
const IDE_LOCK_DIR = path.join(HOME, '.claude', 'ide');

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
}

function errorText(err) {
  return String((err.stderr && err.stderr.toString().trim()) || err.message).split('\n')[0];
}

function tryRun(cmd, args, opts) {
  try {
    return { ok: true, out: run(cmd, args, opts) };
  } catch (err) {
    return { ok: false, err: errorText(err) };
  }
}

function runJson(cmd, args, opts) {
  const out = run(cmd, args, opts);
  try {
    return JSON.parse(out);
  } catch {
    throw new Error(`${cmd} ${args.slice(0, 2).join(' ')}: unparseable output: ${out.slice(0, 200)}`);
  }
}

function herdr(...args) {
  const response = runJson('herdr', args);
  if (response.error) throw new Error(`herdr ${args.slice(0, 2).join(' ')}: ${JSON.stringify(response.error)}`);
  return response.result;
}

// For socket methods the CLI doesn't wrap, e.g. tab.move.
function herdrSocket(method, params) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(process.env.HERDR_SOCKET_PATH);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(`${JSON.stringify({ id: method, method, params })}\n`));
    socket.on('data', chunk => {
      buffer += chunk;
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      socket.destroy();
      try {
        const response = JSON.parse(buffer.slice(0, end));
        if (response.error) reject(new Error(`herdr ${method}: ${JSON.stringify(response.error)}`));
        else resolve(response.result);
      } catch {
        reject(new Error(`herdr ${method}: unparseable response: ${buffer.slice(0, 200)}`));
      }
    });
    socket.on('error', reject);
    socket.on('close', () => reject(new Error(`herdr ${method}: socket closed without a response`)));
  });
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// macOS is case-insensitive: ~/code is really ~/Code, and nvim's getcwd() and
// herdr's pane cwd report the on-disk case. realpathSync keeps the case it was
// given, so only .native makes path comparisons against those match.
function canonical(p) {
  const tail = [];
  let head = p;
  while (!fs.existsSync(head)) {
    tail.unshift(path.basename(head));
    head = path.dirname(head);
  }
  return path.join(fs.realpathSync.native(head), ...tail);
}

// Old central worktree home: pruned, never added to.
const LEGACY_ROOT = canonical(path.join(HOME, 'Code', 'worktrees'));

function within(p, dir) {
  return p === dir || p.startsWith(dir + '/');
}

function ideLockFiles(dir = IDE_LOCK_DIR) {
  return new Set(fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.lock')) : []);
}

function lockMatches(lock, target, exact) {
  const folders = (lock && lock.workspaceFolders) || [];
  if (!exact) return folders.some(folder => within(target, folder));
  const want = canonical(target);
  return folders.some(folder => typeof folder === 'string' && canonical(folder) === want);
}

function waitForIdeLock(target, timeoutMs, { exact = false, ignore = new Set(), dir = IDE_LOCK_DIR } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const file of ideLockFiles(dir)) {
      if (ignore.has(file)) continue;
      let lock;
      try {
        lock = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      } catch {
        continue; // a lock file mid-write, or one from another IDE's format
      }
      if (lockMatches(lock, target, exact)) return true;
    }
    sleep(500);
  }
  return false;
}

// agent start needs the pane at its shell prompt; a fresh pane's zsh may still be loading.
// false: Claude launched in the pane but never reported ready, e.g. it is sitting on a dialog.
function startAgent(name, pane, args) {
  const deadline = Date.now() + 15000;
  for (;;) {
    const attempt = tryRun('herdr', ['agent', 'start', name, '--kind', 'claude', '--pane', pane, '--', ...args]);
    if (attempt.ok) return true;
    // A failed attempt can still register the name, so the retry collides with its own agent.
    if (/agent_name_taken/.test(attempt.err) && attempt.err.includes(`pane_id=${pane} `)) return false;
    if (Date.now() > deadline) throw new Error(`claude didn't start: ${attempt.err}`);
    sleep(1000);
  }
}

module.exports = {
  run, tryRun, runJson, errorText, herdr, herdrSocket, sleep, canonical, within,
  ideLockFiles, lockMatches, waitForIdeLock, startAgent, IDE_LOCK_DIR, LEGACY_ROOT,
};
