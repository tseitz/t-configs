#!/usr/bin/env node
/**
 * Finds git worktrees whose branch is merged and removes the ones that hold nothing else.
 *
 * Usage:
 *   worktree-prune.js [path ...]         list each worktree and its verdict; remove nothing
 *   worktree-prune.js [path ...] --yes   remove the finished ones
 *   worktree-prune.js --check            install.sh --check lines; no fetch, removes nothing
 *
 * Local branches stay. Detached pr-<n> worktrees belong to review-prs --prune.
 * Needs the network and the process list, outside the Claude Code sandbox.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { canonical, within, errorText, LEGACY_ROOT } = require('./lib/herdr');
const { worktreeBranches, worktreeHome, inProgressOp, shq } = require('./lib/git');

const CODE = path.join(os.homedir(), 'Code');
const CLONE_DEPTH = 4;
const TIMEOUT_MS = 60000;
const MAX_OUTPUT = 512 * 1024 * 1024;

// Everything matched here is deleted unseen, so only names a tool always rebuilds.
const REBUILT_DIRS = new Set([
  'node_modules', '.venv', '__pycache__', '.pytest_cache', '.ruff_cache', '.mypy_cache',
  '.turbo', '.next', '.svelte-kit', '.parcel-cache',
]);
const REBUILT_FILES = new Set(['.DS_Store', '.eslintcache']);
const REBUILT_BESIDE = {
  'package.json': ['dist', 'coverage', '.husky/_'],
  Gemfile: ['vendor/bundle', 'app/assets/builds', 'log', 'tmp/cache'],
};

const OFFLINE = /error connecting|could not resolve|no such host|dial tcp|timed? ?out|network is unreachable/i;

// --check runs unattended in every clone, and a repo unpacked from an archive brings its own config.
const NO_REPO_PROGRAMS = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null'];

function exec(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
    ...opts,
  });
}

function git(dir, ...args) {
  return exec('git', [...NO_REPO_PROGRAMS, '-C', dir, ...args]);
}

// Local settings that make git start a program. hooksPath and fsmonitor are common and switched off above instead.
const PROGRAM_KEYS = /^(core\.(sshcommand|gitproxy|askpass|alternaterefscommand)|credential\.(.*\.)?helper|filter\..*\.(clean|smudge|process)|gpg\.(.*\.)?program|gpg\..*command|remote\..*\.(uploadpack|vcs)|protocol\..*|gc\.recentobjectshook|hook\..*|lfs\.(extension|customtransfer)\..*|lfs\.(.*\.)?standalonetransferagent)$/is;

// Local settings that can send a fetch, and the GitHub token with it, through someone else's server.
const TRANSPORT_KEYS = /^(http\..*|url\..*|remote\..*\.proxy(authmethod)?)$/is;

// Whole values, and only for their own key: git runs the same text differently elsewhere.
const KNOWN_PROGRAMS = [
  [/^credential\.(.*\.)?helper$/is, ['', '!gh auth git-credential', '!/opt/homebrew/bin/gh auth git-credential', '!/usr/bin/gh auth git-credential']],
  [/^filter\.git-crypt\.clean$/i, ['"git-crypt" clean']],
  [/^filter\.git-crypt\.smudge$/i, ['"git-crypt" smudge']],
];

function isKnown(key, value) {
  return KNOWN_PROGRAMS.some(([keys, values]) => keys.test(key) && values.includes(value));
}

function refuseUnsafeConfig(dir) {
  const fields = git(dir, 'config', '--list', '--show-scope', '-z').split('\0');
  const named = fields.flatMap((entry, i) => {
    if (i % 2 === 0 || !['local', 'worktree'].includes(fields[i - 1])) return [];
    const [key, ...value] = entry.split('\n');
    return (PROGRAM_KEYS.test(key) || TRANSPORT_KEYS.test(key)) && !isKnown(key, value.join('\n')) ? [key] : [];
  });
  if (named.length) throw new Error(`its own git config can start a program or redirect a fetch (${some([...new Set(named)])}); look at it by hand`);
}

function split(text, separator = '\n') {
  return text.split(separator).filter(Boolean);
}

// merge-base exits 128 for a commit that isn't here, which must not read as "not merged".
function isAncestor(dir, commit, of) {
  const r = spawnSync('git', ['-C', dir, 'merge-base', '--is-ancestor', commit, of], { encoding: 'utf8', timeout: TIMEOUT_MS });
  if (r.status === 0) return true;
  if (r.status === 1) return false;
  throw new Error(`can't compare ${commit.slice(0, 9)} with ${of.slice(0, 40)}: ${split(r.stderr || String(r.error))[0]}`);
}

const COMMITTED = /^(commit|cherry-pick|revert|am)\b/;

function headLog(wt) {
  const log = path.resolve(wt, git(wt, 'rev-parse', '--git-path', 'logs/HEAD').trim());
  if (!fs.existsSync(log)) throw new Error('no HEAD reflog, so commits made here are unknown');
  return split(fs.readFileSync(log, 'utf8')).map(line => {
    const [ids, subject = ''] = line.split('\t');
    return { oid: ids.split(' ')[1], subject };
  });
}

function branchLog(wt, branch) {
  return split(git(wt, 'reflog', 'show', '--format=%H%x09%gs', `refs/heads/${branch}`, '--')).map(line => {
    const [oid, subject = ''] = line.split('\t');
    return { oid, subject };
  });
}

// On this branch and in this worktree: either log alone also holds work from before one was reused.
function committedHere(wt, branch) {
  const here = new Set(headLog(wt).filter(e => COMMITTED.test(e.subject)).map(e => e.oid));
  return branchLog(wt, branch).filter(e => COMMITTED.test(e.subject) && here.has(e.oid)).map(e => e.oid);
}

function findPrs(wt, branch) {
  const fields = 'number,state,headRefOid,isCrossRepository';
  return JSON.parse(exec('gh', ['pr', 'list', '--head', branch, '--state', 'all', '--json', fields], { cwd: wt }));
}

function gitOrNull(wt, ...args) {
  const r = spawnSync('git', ['-C', wt, ...args], { encoding: 'utf8', timeout: TIMEOUT_MS });
  return r.status === 0 ? r.stdout.trim() : null;
}

function mergedBy(wt, branch, prs = findPrs) {
  const head = git(wt, 'rev-parse', 'HEAD').trim();
  const trunk = gitOrNull(wt, 'symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD');
  // A worktree with no commits yet is also an ancestor of the trunk.
  if (trunk && isAncestor(wt, head, trunk) && committedHere(wt, branch).some(oid => isAncestor(wt, oid, head))) return `in ${trunk}`;

  if (!/github/i.test(gitOrNull(wt, 'remote', 'get-url', 'origin') || '')) return null;
  const own = prs(wt, branch).filter(pr => !pr.isCrossRepository);
  if (own.some(pr => pr.state === 'OPEN')) return null;
  const done = own.filter(p => p.state === 'MERGED');
  const pr = done.find(p => p.headRefOid === head) || done.find(p => isAncestor(wt, head, p.headRefOid));
  return pr ? `PR #${pr.number} merged` : null;
}

// A name that isn't UTF-8 decodes to one that isn't on disk, which would read as "not there".
function splitPaths(text) {
  if (text.includes('\u{fffd}')) throw new Error("a file name here isn't valid UTF-8; look at it by hand");
  return split(text, '\0');
}

function hiddenEdits(wt) {
  return splitPaths(git(wt, 'ls-files', '-v', '-z'))
    .filter(entry => /^[a-zS] /.test(entry))
    .map(entry => entry.slice(2))
    .filter(file => fs.existsSync(path.join(wt, file)));
}

function submodules(wt) {
  return splitPaths(git(wt, 'ls-files', '-s', '-z'))
    .filter(entry => entry.startsWith('160000 '))
    .map(entry => entry.slice(entry.indexOf('\t') + 1))
    .filter(dir => fs.existsSync(path.join(wt, dir, '.git')));
}

function isRebuilt(wt, file) {
  const parts = file.split('/');
  if (REBUILT_FILES.has(parts.at(-1)) || parts.slice(0, -1).some(p => REBUILT_DIRS.has(p))) return true;
  return Object.entries(REBUILT_BESIDE).some(([marker, dirs]) => dirs.some(dir => {
    const at = `/${file}`.indexOf(`/${dir}/`);
    return at >= 0 && fs.existsSync(path.join(wt, file.slice(0, at), marker));
  }));
}

function sameInClone(wt, clone, file) {
  const here = path.join(wt, file);
  const there = path.join(clone, file);
  if (!fs.existsSync(there)) return false;
  // A link back into the worktree would compare the only copy with itself.
  if (within(canonical(there), canonical(wt))) return false;
  const [a, b] = [fs.statSync(here), fs.statSync(there)];
  return a.isFile() && b.isFile() && a.size === b.size && fs.readFileSync(here).equals(fs.readFileSync(there));
}

function onlyHere(wt, clone) {
  const r = spawnSync('git', [...NO_REPO_PROGRAMS, '-C', wt, 'ls-files', '-oi', '--exclude-standard', '-z'], { encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT });
  // git skips a folder it can't open with only a warning and exit 0.
  if (r.status !== 0 || r.stderr) throw new Error(`can't list ignored files: ${split(r.stderr || String(r.error))[0]}`);
  return splitPaths(r.stdout).filter(file => {
    // A nested repo or worktree: git lists it as one entry and never looks inside.
    if (file.endsWith('/')) return true;
    if (isRebuilt(wt, file) || fs.lstatSync(path.join(wt, file)).isSymbolicLink()) return false;
    return !sameInClone(wt, clone, file);
  });
}

// Commits made on a detached HEAD are on no branch, and their only record goes with the worktree.
function strayCommits(wt, branch) {
  const log = headLog(wt);
  // A blank first entry is the worktree's creation. Without it the log was trimmed, and a commit made here can look checked out.
  const whole = log.length > 0 && log[0].subject === '';
  const onlyVisited = oid => whole && log.filter(e => e.oid === oid).every(e => e.subject === '' || e.subject.startsWith('checkout: '));
  const tips = log.flatMap(({ oid, subject }) => {
    // Leaving a detached HEAD names its last commit, however that commit was made (rebase, pull, ...).
    const left = subject.match(/^checkout: moving from ([0-9a-f]{40,64}) to /);
    return [left && !onlyVisited(left[1]) && left[1], /^(commit|cherry-pick|revert|merge|am|pull)\b/.test(subject) && oid].filter(Boolean);
  });
  const known = new Set(branchLog(wt, branch).map(e => e.oid));
  // refs/worktree/* goes with the worktree, so it can't vouch for a commit.
  const onRef = oid => git(wt, 'for-each-ref', '--count=1', '--contains', oid, 'refs/heads', 'refs/remotes', 'refs/tags') !== '';
  return [...new Set(tips)].filter(oid => !known.has(oid) && !onRef(oid));
}

function procCwds() {
  return fs.readdirSync('/proc').filter(pid => /^\d+$/.test(pid)).flatMap(pid => {
    try {
      return [{ pid: Number(pid), name: fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(), cwd: fs.readlinkSync(`/proc/${pid}/cwd`) }];
    } catch {
      return []; // exited, or another user's
    }
  });
}

function lsofCwds() {
  const r = spawnSync('lsof', ['-w', '-d', 'cwd', '-Fpcn'], {
    encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, env: { ...process.env, LC_ALL: 'en_US.UTF-8' }, // else it escapes non-ASCII paths
  });
  return split(r.stdout || '', /^p(?=\d)/m).map(block => {
    const [pid, ...fields] = block.split('\n');
    const field = key => (fields.find(f => f[0] === key) || '').slice(1);
    return { pid: Number(pid), name: field('c'), cwd: field('n') };
  });
}

function usersOf(wt, list = fs.existsSync('/proc/self/cwd') ? procCwds : lsofCwds) {
  const all = list();
  // lsof exits 1 for "no match" and for real errors alike, so prove it can see.
  if (!all.some(p => p.pid === process.pid)) throw new Error("can't read the process list");
  const dir = canonical(wt);
  return all.filter(p => p.cwd && within(p.cwd, dir));
}

function some(items) {
  return items.slice(0, 3).join(', ') + (items.length > 3 ? ` and ${items.length - 3} more` : '');
}

function blockerOf({ path: wt, branch, locked, clone }) {
  if (locked) return 'it is locked';
  const op = inProgressOp(wt);
  if (op) return `an operation is in progress (${op})`;
  // Before status, which would run git inside each submodule under its own config.
  const modules = submodules(wt);
  if (modules.length) return `it has checked-out submodules: ${some(modules)}`;
  const dirty = split(git(wt, 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=all'));
  if (dirty.length) return `it has ${dirty.length} uncommitted change(s)`;
  const hidden = hiddenEdits(wt);
  if (hidden.length) return `git is told to ignore edits to ${some(hidden)}`;
  const stray = strayCommits(wt, branch);
  if (stray.length) return `commits on no branch: ${some(stray.map(oid => oid.slice(0, 9)))}`;
  const files = onlyHere(wt, clone);
  if (files.length) return `ignored files differ from the main clone: ${some(files)}`;
  return null;
}

/** state: gone | active | unknown | busy | blocked | finished. Only finished may be removed. */
function judge(worktree, { prs, processes } = {}) {
  const { path: wt, branch } = worktree;
  if (!fs.existsSync(wt)) return { state: 'gone', why: 'folder is missing; git worktree prune clears the record' };
  if (!branch) return { state: 'active', why: 'not on a branch' };
  try {
    refuseUnsafeConfig(wt);
    const merged = mergedBy(wt, branch, prs);
    if (!merged) return { state: 'active', why: 'not merged' };
    const blocker = blockerOf(worktree);
    if (blocker) return { state: 'blocked', why: `${merged}, but ${blocker}` };
    const users = usersOf(wt, processes);
    if (users.length) return { state: 'busy', why: `${merged}, but in use by ${some(users.map(p => `${p.name} (${p.pid})`))}` };
    return { state: 'finished', why: merged };
  } catch (err) {
    return { state: 'unknown', why: errorText(err), offline: OFFLINE.test(errorText(err)) };
  }
}

function findClones(dir, { depth = CLONE_DEPTH, skip = LEGACY_ROOT, unreadable = [] } = {}) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (!['EACCES', 'EPERM'].includes(err.code)) throw err;
    unreadable.push(dir);
    return [];
  }
  const here = entries.some(e => e.name === '.git' && e.isDirectory()) ? [dir] : [];
  if (depth === 0) return here;
  return entries
    .filter(e => e.isDirectory() && !e.name.startsWith('.') && !e.name.endsWith('.worktrees') && e.name !== 'node_modules')
    .map(e => path.join(dir, e.name))
    .filter(sub => sub !== skip)
    .reduce((all, sub) => [...all, ...findClones(sub, { depth: depth - 1, skip, unreadable })], here);
}

function linkedWorktrees(clone) {
  return worktreeBranches(clone).slice(1).map(w => ({ ...w, path: canonical(w.path), clone }));
}

function subfolders(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(dir, e.name));
}

function remove({ path: wt, clone }, root = LEGACY_ROOT) {
  git(clone, 'worktree', 'remove', wt);
  const parent = path.dirname(wt);
  const home = parent === worktreeHome(clone) || path.dirname(parent) === root;
  if (home && fs.readdirSync(parent).length === 0) fs.rmdirSync(parent);
}

function parseArgs(argv) {
  const flags = argv.filter(a => a.startsWith('-'));
  const bad = flags.find(f => !['--yes', '--check'].includes(f));
  if (bad) throw new Error(`unknown argument ${bad}`);
  const opts = {
    yes: flags.includes('--yes'),
    check: flags.includes('--check'),
    paths: argv.filter(a => !a.startsWith('-')).map(p => canonical(path.resolve(p))),
  };
  if (opts.yes && opts.check) throw new Error('--yes and --check do not combine');
  return opts;
}

function printable(text) {
  return String(text).replace(/[\x00-\x1f\x7f-\x9f]/g, '?').slice(0, 2000);
}

function checkLines(results, { loose = [], empty = [], unreadable = [] } = {}, root = LEGACY_ROOT) {
  const out = results.flatMap(({ wt, verdict }) => {
    const { state, why, offline } = verdict;
    const found = {
      finished: `[warn] finished worktree: ${wt.path} (${why}). Remove with: worktree-prune --yes ${shq(wt.path)}`,
      blocked: `[warn] finished worktree: ${wt.path} (${why}). Look at it by hand`,
      busy: `[info] finished worktree still open: ${wt.path} (${why})`,
      gone: `[warn] ${wt.path}: ${why}`,
      unknown: `[${offline ? 'info' : 'warn'}] can't judge worktree ${wt.path}: ${why}`,
    }[state];
    const home = worktreeHome(wt.clone);
    const misplaced = state !== 'gone' && !within(wt.path, home) && !within(wt.path, root) && `[warn] worktree outside ${home}: ${wt.path}`;
    return [found, misplaced].filter(Boolean);
  });
  out.push(...loose.map(dir => `[warn] worktree folder that no clone knows: ${dir}`));
  out.push(...empty.map(dir => `[warn] empty folder: ${dir}. Remove with: worktree-prune --yes`));
  out.push(...unreadable.map(dir => `[info] can't look for clones in ${dir}`));
  if (!out.some(line => line.startsWith('[warn]'))) out.push('[ok]   no finished or misplaced worktrees');
  return out.map(printable);
}

function say(status, what, why) {
  console.log(printable(`  ${status.padEnd(13)} ${what}  ${why}`));
}

function fetchError(clone) {
  try {
    refuseUnsafeConfig(clone);
    git(clone, 'fetch', '--quiet', '--no-recurse-submodules', '--no-auto-maintenance');
    return null;
  } catch (err) {
    return errorText(err);
  }
}

function settle(wt, yes) {
  const verdict = judge(wt);
  if (verdict.state === 'unknown') return { status: 'failed', why: verdict.why };
  if (verdict.state !== 'finished') return { status: 'kept', why: verdict.why };
  if (!yes) return { status: 'would remove', why: verdict.why };
  try {
    remove(wt);
    return { status: 'removed', why: verdict.why };
  } catch (err) {
    return { status: 'failed', why: `${errorText(err)}; files may be left in that folder` };
  }
}

function main(opts) {
  const repo = git(__dirname, 'rev-parse', '--show-toplevel').trim();
  const unreadable = [];
  const clones = [...new Set([...(fs.existsSync(CODE) ? findClones(canonical(CODE), { unreadable }) : []), repo])];
  const known = clones.flatMap(linkedWorktrees);
  const missing = opts.paths.find(p => !known.some(wt => wt.path === p));
  if (missing) throw new Error(`${missing} is not a worktree of any clone in ${CODE}`);
  const chosen = opts.paths.length ? known.filter(wt => opts.paths.includes(wt.path)) : known;

  const homes = [...new Set(clones.map(worktreeHome))].filter(dir => fs.existsSync(dir));
  const repoFolders = [...subfolders(LEGACY_ROOT), ...homes];
  const loose = repoFolders.flatMap(subfolders).filter(dir => !known.some(wt => within(wt.path, dir)));
  const empty = repoFolders.filter(dir => fs.readdirSync(dir).length === 0);

  if (opts.check) {
    checkLines(chosen.map(wt => ({ wt, verdict: judge(wt) })), { loose, empty, unreadable }).forEach(line => console.log(line));
    return 0;
  }

  const fetchErrors = new Map([...new Set(chosen.map(wt => wt.clone))].map(clone => [clone, fetchError(clone)]));
  let failed = false;
  for (const wt of chosen) {
    const stale = fetchErrors.get(wt.clone);
    const { status, why } = stale ? { status: 'failed', why: `not fetched: ${stale}` } : settle(wt, opts.yes);
    if (status === 'failed') failed = true;
    say(status, wt.path, why);
  }
  if (!opts.paths.length) {
    for (const dir of unreadable) say('skipped', dir, "can't look for clones there");
    for (const dir of loose) say('kept', dir, 'no clone knows this folder; look at it by hand');
    for (const dir of empty) {
      if (opts.yes) fs.rmdirSync(dir);
      say(opts.yes ? 'removed' : 'would remove', dir, 'empty folder');
    }
  }
  return failed ? 1 : 0;
}

if (require.main === module) {
  try {
    process.exitCode = main(parseArgs(process.argv.slice(2)));
  } catch (err) {
    console.log(printable(`${process.argv.includes('--check') ? '[err]  ' : ''}worktree-prune: ${errorText(err)}`));
    process.exitCode = 1;
  }
}

module.exports = { judge, remove, findClones, linkedWorktrees, checkLines, parseArgs, isRebuilt, usersOf, refuseUnsafeConfig };
