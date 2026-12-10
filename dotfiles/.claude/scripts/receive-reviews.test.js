const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  parseArgs, isBot, actionableItems, pendingItems, waitingOnMe, snippet, settled, loadState, saveState, decideRoute, names, cleanupVerdict, DEBOUNCE_MS,
} = require('./receive-reviews');

const user = login => ({ login, __typename: 'User' });
const review = (login, state, at, { body = '', comments = 0, typename = 'User' } = {}) => ({
  author: { login, __typename: typename }, state, submittedAt: at, body, comments: { totalCount: comments },
});
const pull = (reviews, comments = []) => ({ reviews: { nodes: reviews }, comments: { nodes: comments } });

test('actionable feedback: humans other than me, with something to read', () => {
  const items = actionableItems(pull([
    review('alice', 'CHANGES_REQUESTED', '2026-12-09T10:00:00Z', { body: 'fix x' }),
    review('alice', 'COMMENTED', '2026-12-09T10:05:00Z', { comments: 2 }),
    review('bob', 'APPROVED', '2026-12-09T10:06:00Z'),
    review('bob', 'APPROVED', '2026-12-09T10:07:00Z', { body: 'lgtm, one nit' }),
    review('me', 'COMMENTED', '2026-12-09T10:08:00Z', { comments: 3 }),
    review('coverage', 'COMMENTED', '2026-12-09T10:09:00Z', { body: 'x', typename: 'Bot' }),
    review('dependabot[bot]', 'COMMENTED', '2026-12-09T10:09:00Z', { body: 'x' }),
    review('carol', 'PENDING', null, { comments: 1 }),
    review('carol', 'DISMISSED', '2026-12-09T10:10:00Z', { body: 'x' }),
  ], [
    { author: user('dave'), createdAt: '2026-12-09T09:00:00Z', body: 'why this approach?' },
    { author: user('dave'), createdAt: '2026-12-09T09:01:00Z', body: '   ' },
    { author: user('me'), createdAt: '2026-12-09T09:02:00Z', body: 'note' },
  ]), 'me');
  assert.deepStrictEqual(items.map(i => `${i.who}:${i.kind}`), [
    'dave:comment', 'alice:changes_requested', 'alice:commented', 'bob:approved',
  ]);
});

const thread = (resolved, login, at, typename = 'User') => ({
  isResolved: resolved, comments: { nodes: [{ author: { login, __typename: typename }, createdAt: at }] },
});
const threads = (...nodes) => ({ reviewThreads: { nodes } });
const item = (kind, body = '', who = 'bob') => ({ at: '2026-12-09T12:00:00Z', who, kind, body });

test('waitingOnMe: an unresolved thread where the reviewer spoke last and is new', () => {
  const T = '2026-12-09T11:00:00Z';
  assert.strictEqual(waitingOnMe(threads(thread(false, 'alice', '2026-12-09T12:00:00Z')), [item('commented')], 'me', T).waiting, true);
  for (const t of [
    thread(true, 'alice', '2026-12-09T12:00:00Z'),
    thread(false, 'me', '2026-12-09T12:00:00Z'),
    thread(false, 'coverage', '2026-12-09T12:00:00Z', 'Bot'),
    thread(false, 'alice', '2026-12-09T10:00:00Z'),
  ]) assert.strictEqual(waitingOnMe(threads(t), [item('commented')], 'me', T).waiting, false);
  assert.strictEqual(waitingOnMe(threads(thread(false, 'alice', '2026-12-09T10:00:00Z')), [item('comment')], 'me', null).waiting, true);
});

test('waitingOnMe: changes requested or a review summary waits; approvals and top-level comments do not', () => {
  const none = threads();
  assert.strictEqual(waitingOnMe(none, [item('changes_requested')], 'me', null).waiting, true);
  assert.strictEqual(waitingOnMe(none, [item('commented', 'please rename x')], 'me', null).waiting, true);
  assert.strictEqual(waitingOnMe(none, [item('approved', 'lgtm'), item('comment', 'nice')], 'me', null).waiting, false);
  assert.strictEqual(waitingOnMe(none, [item('commented', '  ')], 'me', null).waiting, false);
});

test('snippet: newest item with text, collapsed and capped', () => {
  assert.strictEqual(snippet([item('comment', 'first'), item('approved', 'lgtm\n  ship it'), item('approved', '', 'carol')]), 'bob approved: lgtm ship it');
  assert.strictEqual(snippet([item('approved')]), 'bob approved');
  assert.ok(snippet([item('comment', 'x'.repeat(300))]).endsWith('...'));
  assert.ok(snippet([item('comment', 'x'.repeat(300))]).length <= 140);
});

test('isBot treats a missing author (deleted account) as not actionable', () => {
  assert.strictEqual(isBot(null), true);
  assert.strictEqual(isBot(user('x')), false);
});

test('pending is everything newer than handledThrough; null means all', () => {
  const items = [{ at: '2026-12-09T10:00:00Z' }, { at: '2026-12-09T11:00:00Z' }];
  assert.strictEqual(pendingItems(items, null).length, 2);
  assert.strictEqual(pendingItems(items, '2026-12-09T10:00:00Z').length, 1);
  assert.strictEqual(pendingItems(items, '2026-12-09T11:00:00Z').length, 0);
});

test('debounce waits on the newest pending item', () => {
  const at = '2026-12-09T10:00:00Z';
  const t = Date.parse(at);
  const pending = [{ at: '2026-12-09T09:00:00Z' }, { at }];
  assert.strictEqual(settled(pending, t + DEBOUNCE_MS - 1), false);
  assert.strictEqual(settled(pending, t + DEBOUNCE_MS), true);
  assert.strictEqual(settled([], t + DEBOUNCE_MS), false);
});

test('missing or corrupt state refuses to run instead of re-baselining', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-'));
  const file = path.join(dir, 'state.json');
  assert.throws(() => loadState(file), /--baseline/);
  fs.writeFileSync(file, '{oops');
  assert.throws(() => loadState(file), /unreadable/);
  saveState({ prs: { 'o/r#1': { handledThrough: 'x' } } }, file);
  assert.deepStrictEqual(loadState(file), { prs: { 'o/r#1': { handledThrough: 'x' } } });
  assert.deepStrictEqual(fs.readdirSync(dir), ['state.json']);
});

const WT = '/w/repo/feat-mf-1';
const CLONE = '/c/repo';
const pane = (id, cwd, extra = {}) => ({ pane_id: id, tab_id: `t-${id}`, cwd, focused: false, ...extra });
const claude = (id, cwd, status = 'idle', extra = {}) => pane(id, cwd, { agent: 'claude', agent_status: status, ...extra });

test('route: nothing checked out → worktree', () => {
  assert.deepStrictEqual(decideRoute({ checkout: null, pickup: null, panes: [] }), { action: 'worktree' });
});

test('route: the pickup agent on the branch wins over other Claudes', () => {
  const pickup = claude('p1', WT);
  const r = decideRoute({ checkout: { dir: WT, inMainClone: false }, pickup, panes: [pickup, claude('p2', `${WT}/sub`)] });
  assert.deepStrictEqual(r, { action: 'prompt', pane: 'p1' });
});

test('route: a pickup agent elsewhere does not count', () => {
  const pickup = claude('p1', '/somewhere/else');
  const r = decideRoute({ checkout: { dir: WT, inMainClone: false }, pickup, panes: [pickup, claude('p2', WT)] });
  assert.deepStrictEqual(r, { action: 'prompt', pane: 'p2' });
});

test('route: only idle and unfocused gets prompted', () => {
  const at = status => decideRoute({ checkout: { dir: WT, inMainClone: false }, pickup: null, panes: [claude('p', WT, status)] });
  assert.strictEqual(at('idle').action, 'prompt');
  for (const s of ['working', 'blocked', 'done', 'unknown']) assert.strictEqual(at(s).action, 'notify', s);
  const focused = decideRoute({ checkout: { dir: WT, inMainClone: false }, pickup: null, panes: [claude('p', WT, 'idle', { focused: true })] });
  assert.strictEqual(focused.action, 'notify');
});

test('route: a second round to the same pane only notifies', () => {
  const r = decideRoute({ checkout: { dir: WT, inMainClone: false }, pickup: null, panes: [claude('p', WT)], promptedAgent: 'p' });
  assert.strictEqual(r.action, 'notify');
});

test('route: several Claudes on the branch → notify, never guess', () => {
  const r = decideRoute({ checkout: { dir: WT, inMainClone: false }, pickup: null, panes: [claude('a', WT), claude('b', WT)] });
  assert.strictEqual(r.action, 'notify');
});

test('route: main clone needs the pickup agent', () => {
  const main = { dir: CLONE, inMainClone: true };
  assert.strictEqual(decideRoute({ checkout: main, pickup: null, panes: [claude('a', CLONE)] }).action, 'notify');
  const pickup = claude('p', CLONE);
  assert.deepStrictEqual(decideRoute({ checkout: main, pickup, panes: [pickup] }), { action: 'prompt', pane: 'p' });
  assert.strictEqual(decideRoute({ checkout: main, pickup: null, panes: [pane('s', CLONE)] }).action, 'new-tab');
});

test('route: a worktree tab without Claude gets one; an empty checkout gets a tab', () => {
  const wt = { dir: WT, inMainClone: false };
  assert.deepStrictEqual(decideRoute({ checkout: wt, pickup: null, panes: [pane('n', WT)] }), { action: 'add-claude', pane: 'n', tabId: 't-n' });
  assert.deepStrictEqual(decideRoute({ checkout: wt, pickup: null, panes: [pane('x', '/w/repo/feat-mf-10')] }), { action: 'new-tab' });
});

test('names: pickup agent and key label when free, scoped fallbacks when not', () => {
  const free = () => false;
  const taken = () => true;
  assert.deepStrictEqual(names({ key: 'MF-1', repo: 'Repo', number: 7, agentTaken: free, labelTaken: free }), { agent: 'pickup-mf-1', label: 'MF-1' });
  assert.deepStrictEqual(names({ key: 'MF-1', repo: 'Repo', number: 7, agentTaken: taken, labelTaken: taken }), { agent: 'receive-repo-7', label: 'MF-1 Repo#7' });
  assert.deepStrictEqual(names({ key: null, repo: 'Repo', number: 7, agentTaken: free, labelTaken: free }), { agent: 'receive-repo-7', label: 'Repo#7' });
  const long = names({ key: null, repo: 'lci-dashboard-frontend', number: 691, agentTaken: free, labelTaken: free }).agent;
  assert.strictEqual(long, 'receive-lci-dashboard-fronte-691');
  assert.ok(long.length <= 32);
});

test('cleanup removes only a clean, fully-pushed, idle worktree of a finished PR', () => {
  const base = { prState: 'MERGED', exists: true, dirty: false, lostCommits: false, working: false };
  assert.deepStrictEqual(cleanupVerdict(base), { remove: true });
  assert.strictEqual(cleanupVerdict({ ...base, prState: 'OPEN' }).remove, false);
  assert.strictEqual(cleanupVerdict({ ...base, dirty: true }).remove, false);
  assert.strictEqual(cleanupVerdict({ ...base, lostCommits: true }).remove, false);
  assert.strictEqual(cleanupVerdict({ ...base, working: true }).remove, false);
  assert.deepStrictEqual(cleanupVerdict({ ...base, exists: false }), { remove: false, forget: true });
});

test('parseArgs', () => {
  assert.deepStrictEqual(parseArgs(['--dry-run', '--pr', 'o/r#1']), { dryRun: true, baseline: false, pr: 'o/r#1' });
  assert.throws(() => parseArgs(['--pr']), /needs a value/);
  assert.throws(() => parseArgs(['--baseline', '--pr=o/r#1']), /don't mix/);
  assert.throws(() => parseArgs(['--nope']), /unknown/);
});
