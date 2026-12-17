#!/usr/bin/env node
// WorktreeCreate hook: Claude Code's own worktrees go beside the clone, like every other worktree.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { worktreePath } = require('../lib/git');

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BOOTSTRAP = path.join(__dirname, '..', 'worktree-bootstrap.sh');

// stdout carries only the path: Claude Code reads its last line.
function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

function hasRef(clone, ref) {
  try {
    execFileSync('git', ['-C', clone, 'rev-parse', '--verify', '--quiet', ref], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function mainClone(cwd) {
  const common = git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (path.basename(common) !== '.git') throw new Error(`${cwd} keeps its git dir elsewhere (${common}); make this worktree by hand`);
  return fs.realpathSync.native(path.dirname(common));
}

// Only this hook makes worktree-* branches, so a review or ticket worktree is never reused or removed.
function hookBranch(dir) {
  try {
    const ref = git(dir, 'symbolic-ref', '--quiet', 'HEAD');
    return ref.startsWith('refs/heads/worktree-') ? ref.slice('refs/heads/'.length) : null;
  } catch {
    return null;
  }
}

function create({ cwd, name }) {
  if (!NAME.test(name || '') || name.includes('..')) throw new Error(`unsafe worktree name: ${JSON.stringify(name)}`);
  const clone = mainClone(cwd);
  const branch = `worktree-${name}`;
  const dir = worktreePath(clone, branch);
  if (fs.existsSync(dir)) {
    const known = git(clone, 'worktree', 'list', '--porcelain').split('\n').includes(`worktree ${dir}`);
    if (!known || hookBranch(dir) !== branch) throw new Error(`${dir} exists but isn't this session's worktree on ${branch}`);
    return dir;
  }
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const base = hasRef(clone, 'origin/HEAD') ? 'origin/HEAD' : 'HEAD';
  const args = hasRef(clone, `refs/heads/${branch}`) ? [dir, branch] : ['-b', branch, dir, base];
  git(clone, 'worktree', 'add', '--quiet', ...args);
  execFileSync(BOOTSTRAP, ['--skip-install'], { cwd: dir, stdio: ['ignore', 2, 2] });
  return dir;
}

if (require.main === module) {
  try {
    process.stdout.write(`${create(JSON.parse(fs.readFileSync(0, 'utf8')))}\n`);
  } catch (err) {
    process.stderr.write(`worktree-create: ${err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { create, mainClone, hookBranch };
