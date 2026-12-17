const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { run, tryRun } = require('./herdr');

function git(dir, ...args) {
  return run('git', ['-C', dir, ...args]);
}

function tryGit(dir, ...args) {
  return tryRun('git', ['-C', dir, ...args]);
}

function worktreeHome(clone) {
  return path.join(path.dirname(clone), `${path.basename(clone)}.worktrees`);
}

function worktreePath(clone, branch) {
  return path.join(worktreeHome(clone), branch.toLowerCase().replace(/\//g, '-'));
}

const IN_PROGRESS_OPS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', 'BISECT_LOG'];

function worktreeBranches(clone) {
  const list = [];
  let current = null;
  for (const line of git(clone, 'worktree', 'list', '--porcelain').split('\n')) {
    if (line.startsWith('worktree ')) list.push(current = { path: line.slice('worktree '.length), branch: null, locked: false });
    else if (line.startsWith('branch refs/heads/') && current) current.branch = line.slice('branch refs/heads/'.length);
    else if (/^locked\b/.test(line) && current) current.locked = true;
  }
  return list;
}

function shq(value) {
  return /^[A-Za-z0-9._/@:=+-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

function inProgressOp(dir) {
  return IN_PROGRESS_OPS.find(p => fs.existsSync(path.resolve(dir, git(dir, 'rev-parse', '--git-path', p))));
}

function currentBranch(dir) {
  const r = tryGit(dir, 'symbolic-ref', '--short', '-q', 'HEAD');
  return r.ok && r.out ? r.out : null;
}

function dirtyLines(dir) {
  return execFileSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' }).split('\n').filter(Boolean);
}

function notMe(dir, identities) {
  const me = tryGit(dir, 'config', 'user.email');
  return [...new Set(identities)].filter(a => !me.ok || !a.endsWith(`<${me.out}>`));
}

function foreignAuthors(dir, range) {
  return notMe(dir, git(dir, 'log', '--format=%an <%ae>', range).split('\n').filter(Boolean));
}

// A commit I authored can still carry someone else's changes once they rebase or amend it.
function foreignCommits(dir, range) {
  return notMe(dir, git(dir, 'log', '--format=%an <%ae>%n%cn <%ce>', range).split('\n').filter(Boolean));
}

module.exports = {
  git, tryGit, worktreeHome, worktreePath, worktreeBranches, currentBranch, dirtyLines, foreignAuthors, foreignCommits, inProgressOp, shq,
};
