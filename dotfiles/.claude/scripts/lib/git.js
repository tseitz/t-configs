const path = require('path');
const { execFileSync } = require('child_process');
const { run, tryRun, ROOT } = require('./herdr');

function git(dir, ...args) {
  return run('git', ['-C', dir, ...args]);
}

function tryGit(dir, ...args) {
  return tryRun('git', ['-C', dir, ...args]);
}

function worktreePath(repo, branch) {
  return path.join(ROOT, repo, branch.toLowerCase().replace(/\//g, '-'));
}

function worktreeBranches(clone) {
  const list = [];
  let current = null;
  for (const line of git(clone, 'worktree', 'list', '--porcelain').split('\n')) {
    if (line.startsWith('worktree ')) list.push(current = { path: line.slice('worktree '.length), branch: null });
    else if (line.startsWith('branch refs/heads/') && current) current.branch = line.slice('branch refs/heads/'.length);
  }
  return list;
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
  git, tryGit, worktreePath, worktreeBranches, currentBranch, dirtyLines, foreignAuthors, foreignCommits,
};
