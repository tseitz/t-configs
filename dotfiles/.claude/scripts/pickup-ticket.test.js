const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

const {
  parseArgs, parseKey, shq, foreignAuthors, dropSnapshot, branchName, matchRepos, usesClone, ticketBranches, worktreePath, worktreeBranches,
  currentBranch, inProgressOp, dirtyLines, aheadBehind, park, checkout, preflight,
} = require('./pickup-ticket');

test('ticket keys come from bare keys, browse URLs and board URLs', () => {
  assert.strictEqual(parseKey('MF-7352'), 'MF-7352');
  assert.strictEqual(parseKey('mf-7352'), 'MF-7352');
  assert.strictEqual(parseKey('https://inmarket.atlassian.net/browse/MF-7352'), 'MF-7352');
  assert.strictEqual(parseKey('https://inmarket.atlassian.net/jira/software/c/projects/MF/boards/1?selectedIssue=MF-7528&x=1'), 'MF-7528');
  assert.throws(() => parseKey('https://example.com/nothing'));
});

test('flags take = or a separate value, and bad values exit 2', () => {
  const opts = parseArgs(['MF-1', '--repo=ND-Dashboard', '--where', 'worktree', '--start', '--no-brief']);
  assert.deepStrictEqual([opts.target, opts.repo, opts.where, opts.start, opts.brief], ['MF-1', 'ND-Dashboard', 'worktree', true, false]);
  assert.strictEqual(parseArgs(['https://x/browse/MF-1?a=b']).target, 'https://x/browse/MF-1?a=b');
  for (const bad of [[], ['MF-1', '--where', 'there'], ['MF-1', '--on-dirty', 'switch'], ['MF-1', '--repo'], ['MF-1', 'MF-2'], ['MF-1', '--nope']]) {
    assert.throws(() => parseArgs(bad), err => err.code === 2, bad.join(' '));
  }
});

test('branch names drop stopwords, fold accents, cap at five words, fix/ for bugs', () => {
  assert.strictEqual(branchName('Send headline results for every campaign in portfolio answers', 'Story', 'MF-7352'), 'feat/MF-7352-send-headline-results-campaign-portfolio');
  assert.strictEqual(branchName('Exclude LCI v2 campaigns from public v1 /campaigns', 'Bug', 'MF-7528'), 'fix/MF-7528-exclude-lci-v2-campaigns-public');
  assert.strictEqual(branchName('Café crème', 'Story', 'MF-1'), 'feat/MF-1-cafe-creme');
  assert.strictEqual(branchName('the of a', 'Story', 'MF-1'), 'feat/MF-1');
  assert.strictEqual(branchName('', 'Story', 'MF-1'), 'feat/MF-1');
});

test('repos match on component id, including one component for several repos', () => {
  const roster = [
    { name: 'up-hub', jiraComponents: [{ name: 'InMarket Platform', id: '11404' }] },
    { name: 'unified-platform-hub-api', jiraComponents: [{ name: 'InMarket Platform', id: '11404' }] },
    { name: 'ND-Dashboard', jiraComponents: [{ name: 'Renamed In Jira', id: '11869' }] },
    { name: 'InMarKit' },
  ];
  assert.deepStrictEqual(matchRepos(['11869'], roster).map(r => r.name), ['ND-Dashboard']);
  assert.deepStrictEqual(matchRepos([11404], roster).map(r => r.name), ['up-hub', 'unified-platform-hub-api']);
  assert.deepStrictEqual(matchRepos([], roster), []);
});

test('a pane in a nested repo is not using the workspace clone', () => {
  const nested = ['/w/ND-Dashboard', '/w/up-hub'];
  assert.strictEqual(usesClone('/w', '/w', nested), true);
  assert.strictEqual(usesClone('/w/docs', '/w', nested), true);
  assert.strictEqual(usesClone('/w/ND-Dashboard/src', '/w', nested), false);
  assert.strictEqual(usesClone('/w/up-hub-api', '/w', nested), true);
  assert.strictEqual(usesClone('/elsewhere', '/w', nested), false);
});

test('ticket branches match the key on a boundary, case-insensitively, deduped across remotes', () => {
  const refs = ['feat/MF-7352-headline', 'origin/feat/MF-7352-headline', 'origin/fix/mf-7352', 'feat/MF-73520-other', 'feat/MF-735-x', 'origin/HEAD', 'origin', 'main'];
  assert.deepStrictEqual(ticketBranches(refs, 'MF-7352'), [
    { name: 'feat/MF-7352-headline', local: true, remote: true },
    { name: 'fix/mf-7352', local: false, remote: true },
  ]);
  assert.deepStrictEqual(ticketBranches(refs, 'MF-735').map(b => b.name), ['feat/MF-735-x']);
  assert.deepStrictEqual(ticketBranches(['origin/--output=x/MF-1'], 'MF-1'), []);
  assert.throws(() => parseArgs(['MF-1', '--branch', '--evil']), err => err.code === 2);
});

test('worktree paths sit beside the clone and are slugged like herdr', () => {
  assert.strictEqual(worktreePath('/code/ND-Dashboard', 'fix/MF-7528-x'), '/code/ND-Dashboard.worktrees/fix-mf-7528-x');
});

function sh(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pickup-')));
  const origin = path.join(root, 'origin.git');
  const clone = path.join(root, 'clone');
  sh(root, 'init', '-q', '--bare', '-b', 'main', origin);
  sh(root, 'clone', '-q', origin, clone);
  sh(clone, 'config', 'user.email', 'me@example.com');
  sh(clone, 'config', 'user.name', 'Me');
  fs.writeFileSync(path.join(clone, 'a.txt'), 'one\n');
  sh(clone, 'add', '.');
  sh(clone, 'commit', '-q', '-m', 'init');
  sh(clone, 'push', '-q', 'origin', 'main');
  sh(clone, 'switch', '-q', '-c', 'feat/OTHER-1');
  return { root, origin, clone };
}

const plan = (clone, over) => ({ clone, dir: clone, base: 'main', key: 'MF-1', cur: currentBranch(clone), branch: { name: 'feat/MF-1-x', local: false, remote: false }, ...over });

test('stash parks tracked and untracked changes, switches, and its undo restores them', t => {
  const { root, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(clone, 'a.txt'), 'changed\n');
  fs.writeFileSync(path.join(clone, 'new.txt'), 'untracked\n');
  const p = plan(clone, { choice: 'stash' });
  preflight(p);
  const parked = park(p);
  checkout(p);
  assert.strictEqual(currentBranch(clone), 'feat/MF-1-x');
  assert.deepStrictEqual(dirtyLines(clone), []);
  assert.throws(() => sh(clone, 'config', 'branch.feat/MF-1-x.merge'), 'a new branch must not track the base');
  execFileSync('sh', ['-c', parked.undo]);
  assert.strictEqual(currentBranch(clone), 'feat/OTHER-1');
  assert.strictEqual(fs.readFileSync(path.join(clone, 'a.txt'), 'utf8'), 'changed\n');
  assert.ok(fs.existsSync(path.join(clone, 'new.txt')));
});

test('wip commits on the old branch and its undo puts the changes back uncommitted', t => {
  const { root, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(clone, 'a.txt'), 'changed\n');
  const p = plan(clone, { choice: 'wip' });
  const parked = park(p);
  checkout(p);
  assert.strictEqual(sh(clone, 'log', '-1', '--format=%s', 'feat/OTHER-1'), 'wip: parked for MF-1');
  execFileSync('sh', ['-c', parked.undo]);
  assert.deepStrictEqual(dirtyLines(clone), [' M a.txt']);
});

test('drop discards changes and untracked files but keeps ignored ones', t => {
  const { root, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(clone, '.gitignore'), '.env\n');
  sh(clone, 'add', '.gitignore');
  sh(clone, 'commit', '-q', '-m', 'ignore');
  fs.writeFileSync(path.join(clone, '.env'), 'SECRET=1\n');
  fs.writeFileSync(path.join(clone, 'stray.txt'), 'x\n');
  fs.writeFileSync(path.join(clone, 'a.txt'), 'changed\n');
  park(plan(clone, { choice: 'drop', dropSnapshot: dropSnapshot(clone) }));
  assert.deepStrictEqual(dirtyLines(clone), []);
  assert.ok(fs.existsSync(path.join(clone, '.env')));
});

test('checkout reuses a remote branch by tracking it, and fast-forward status is reported', t => {
  const { root, origin, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const other = path.join(root, 'other');
  sh(root, 'clone', '-q', origin, other);
  sh(other, 'config', 'user.email', 'teammate@example.com');
  sh(other, 'config', 'user.name', 'Teammate');
  sh(other, 'switch', '-q', '-c', 'fix/MF-1-y');
  fs.writeFileSync(path.join(other, 'b.txt'), 'b\n');
  sh(other, 'add', '.');
  sh(other, 'commit', '-q', '-m', 'b');
  sh(other, 'push', '-q', 'origin', 'fix/MF-1-y');
  sh(clone, 'fetch', '-q', 'origin');

  checkout(plan(clone, { choice: 'switch', branch: { name: 'fix/MF-1-y', local: false, remote: true } }));
  assert.strictEqual(currentBranch(clone), 'fix/MF-1-y');
  assert.strictEqual(sh(clone, 'rev-parse', '--abbrev-ref', 'fix/MF-1-y@{u}'), 'origin/fix/MF-1-y');

  sh(other, 'commit', '-q', '--allow-empty', '-m', 'c');
  sh(other, 'push', '-q', 'origin', 'fix/MF-1-y');
  sh(clone, 'fetch', '-q', 'origin');
  assert.deepStrictEqual(aheadBehind(clone, 'fix/MF-1-y'), { ahead: 0, behind: 1 });
});

test('worktree mode adds a new branch off origin/base without touching the clone', t => {
  const { root, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(clone, 'a.txt'), 'dirty\n');
  const dir = path.join(root, 'wt', 'feat-mf-1-x');
  const p = plan(clone, { choice: 'worktree', dir });
  preflight(p);
  checkout(p);
  assert.strictEqual(currentBranch(dir), 'feat/MF-1-x');
  assert.strictEqual(currentBranch(clone), 'feat/OTHER-1');
  assert.deepStrictEqual(dirtyLines(clone), [' M a.txt']);
  assert.deepStrictEqual(worktreeBranches(clone).map(w => w.branch), ['feat/OTHER-1', 'feat/MF-1-x']);
  assert.throws(() => preflight(p), /already exists/);
});

test('preflight refuses a base branch that is not on origin', t => {
  const { root, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => preflight(plan(clone, { base: 'develop', choice: 'switch' })), /origin\/develop not found/);
});

test('an in-progress merge is detected', t => {
  const { root, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.strictEqual(inProgressOp(clone), undefined);
  fs.writeFileSync(path.join(sh(clone, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'), `${sh(clone, 'rev-parse', 'HEAD')}\n`);
  assert.strictEqual(inProgressOp(clone), 'MERGE_HEAD');
});

test('currentBranch is null on a detached HEAD', t => {
  const { root, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  sh(clone, 'switch', '-q', '--detach');
  assert.strictEqual(currentBranch(clone), null);
});

test('undo hints quote anything a shell would read', () => {
  assert.strictEqual(shq('feat/MF-1-x'), 'feat/MF-1-x');
  assert.strictEqual(shq('a;b$(id)'), "'a;b$(id)'");
  assert.strictEqual(shq("it's"), "'it'\\''s'");
});

test('commits by someone else on an incoming range are named; my own are not', t => {
  const { root, origin, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const other = path.join(root, 'other');
  sh(root, 'clone', '-q', origin, other);
  sh(other, 'config', 'user.email', 'teammate@example.com');
  sh(other, 'config', 'user.name', 'Teammate');
  sh(other, 'switch', '-q', '-c', 'fix/MF-1-y');
  sh(other, 'commit', '-q', '--allow-empty', '-m', 'theirs');
  sh(other, 'config', 'user.email', 'me@example.com');
  sh(other, 'config', 'user.name', 'Me');
  sh(other, 'commit', '-q', '--allow-empty', '-m', 'mine on top');
  sh(other, 'push', '-q', 'origin', 'fix/MF-1-y');
  sh(clone, 'fetch', '-q', 'origin');
  assert.deepStrictEqual(foreignAuthors(clone, 'origin/main..origin/fix/MF-1-y'), ['Teammate <teammate@example.com>']);
  assert.deepStrictEqual(foreignAuthors(clone, 'origin/main..origin/main'), []);
});

test('drop refuses when the clone changed after the confirmation', t => {
  const { root, clone } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(clone, 'a.txt'), 'changed\n');
  const p = plan(clone, { choice: 'drop', dropSnapshot: dropSnapshot(clone) });
  fs.writeFileSync(path.join(clone, 'later.txt'), 'written after confirm\n');
  assert.throws(() => park(p), /changed since you confirmed/);
  assert.ok(fs.existsSync(path.join(clone, 'later.txt')));
});
