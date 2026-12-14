const test = require('node:test');
const assert = require('node:assert');
const { workingMs, inWorkingHours, waitingSince, HOUR_MS } = require('./lib/review-queue');
const {
  parseArgs, formatDuration, overdue, stalePending, message, notifyStatus, SLA_MS, PENDING_IDLE_MS,
} = require('./review-sla');

// Dec 2026: Mon 7, Tue 8, Wed 9, Fri 11, Sat 12, Sun 13, Mon 14
const at = (day, h = 0, min = 0) => new Date(2026, 11, day, h, min).getTime();
const iso = (day, h = 0, min = 0) => new Date(at(day, h, min)).toISOString();

test('workingMs: partial day', () => {
  assert.strictEqual(workingMs(at(9, 10), at(9, 12, 30)), 2.5 * HOUR_MS);
});

test('workingMs: clips to the 09:00-17:00 window', () => {
  assert.strictEqual(workingMs(at(9, 7), at(9, 20)), 8 * HOUR_MS);
});

test('workingMs: overnight skips the closed hours', () => {
  assert.strictEqual(workingMs(at(9, 16), at(10, 10)), 2 * HOUR_MS);
});

test('workingMs: a weekend counts for nothing', () => {
  assert.strictEqual(workingMs(at(11, 16), at(14, 10)), 2 * HOUR_MS);
  assert.strictEqual(workingMs(at(12, 9), at(13, 17)), 0);
});

test('workingMs: from == to and from > to are zero', () => {
  assert.strictEqual(workingMs(at(9, 10), at(9, 10)), 0);
  assert.strictEqual(workingMs(at(9, 12), at(9, 10)), 0);
});

test('inWorkingHours: weekday 09:00 inclusive to 17:00 exclusive', () => {
  assert.ok(inWorkingHours(at(9, 9)));
  assert.ok(inWorkingHours(at(9, 16, 59)));
  assert.ok(!inWorkingHours(at(9, 17)));
  assert.ok(!inWorkingHours(at(9, 8, 59)));
  assert.ok(!inWorkingHours(at(12, 12)));
});

const ME = 'me';
const user = login => ({ requestedReviewer: { login } });
const requested = (day, h, login = ME) => ({ __typename: 'ReviewRequestedEvent', createdAt: iso(day, h), ...user(login) });
const ready = (day, h) => ({ __typename: 'ReadyForReviewEvent', createdAt: iso(day, h) });
const pr = (over = {}) => ({
  number: 1,
  url: 'https://github.com/NinthDecimal/repo-a/pull/1',
  isDraft: false,
  createdAt: iso(7, 9),
  repository: { nameWithOwner: 'NinthDecimal/repo-a' },
  reviewRequests: { nodes: [user(ME)] },
  timelineItems: { nodes: [] },
  reviews: { nodes: [] },
  ...over,
});

test('waitingSince: team-only request is null', () => {
  assert.strictEqual(waitingSince(pr({ reviewRequests: { nodes: [{ requestedReviewer: {} }] } }), ME), null);
});

test('waitingSince: request for someone else is null', () => {
  assert.strictEqual(waitingSince(pr({ reviewRequests: { nodes: [user('bob')] } }), ME), null);
});

test('waitingSince: draft is null', () => {
  assert.strictEqual(waitingSince(pr({ isDraft: true }), ME), null);
});

test('waitingSince: a re-request restarts the clock; others\' requests are ignored', () => {
  const timelineItems = { nodes: [requested(7, 10), requested(8, 15), requested(9, 9, 'bob')] };
  assert.strictEqual(waitingSince(pr({ timelineItems }), ME), at(8, 15));
});

test('waitingSince: a later ready-for-review wins', () => {
  const timelineItems = { nodes: [requested(7, 10), ready(8, 11)] };
  assert.strictEqual(waitingSince(pr({ timelineItems }), ME), at(8, 11));
});

test('waitingSince: falls back to createdAt when the timeline window has nothing', () => {
  assert.strictEqual(waitingSince(pr(), ME), at(7, 9));
});

test('overdue: strictly over 4 working hours, longest wait first', () => {
  const exactly = pr({ number: 1, timelineItems: { nodes: [requested(9, 9)] } });
  const over = pr({ number: 2, timelineItems: { nodes: [requested(9, 9)] } });
  const older = pr({ number: 3, timelineItems: { nodes: [requested(8, 9)] } });
  const now = at(9, 13);
  assert.deepStrictEqual(overdue([exactly], ME, now), []);
  const list = overdue([over, older], ME, at(9, 13, 1));
  assert.deepStrictEqual(list.map(e => e.pull.number), [3, 2]);
  assert.ok(list[1].waitedMs > SLA_MS);
});

test('overdue: overnight waits count only working hours', () => {
  const p = pr({ timelineItems: { nodes: [requested(8, 15)] } });
  assert.deepStrictEqual(overdue([p], ME, at(9, 10)), []);
  assert.strictEqual(overdue([p], ME, at(9, 12)).length, 1);
});

const pending = (updatedAt, comments = [], total = comments.length) => ({
  reviews: { nodes: [{ updatedAt, comments: { totalCount: total, nodes: comments.map(c => ({ updatedAt: c })) } }] },
});

test('stalePending: idle past 30 minutes only, latest comment counts', () => {
  const now = at(9, 12);
  const fresh = pr({ number: 1, ...pending(iso(9, 11), [iso(9, 11, 45)]) });
  const edge = pr({ number: 2, ...pending(iso(9, 11, 30)) });
  const stale = pr({ number: 3, ...pending(iso(9, 9), [iso(9, 11, 29)], 2) });
  const none = pr({ number: 4 });
  const list = stalePending([fresh, edge, stale, none], now);
  assert.deepStrictEqual(list.map(e => e.pull.number), [3]);
  assert.strictEqual(list[0].comments, 2);
  assert.strictEqual(list[0].idleMs, 31 * 60 * 1000);
  assert.ok(list[0].idleMs > PENDING_IDLE_MS);
});

test('formatDuration', () => {
  assert.strictEqual(formatDuration(5 * HOUR_MS + 10 * 60000), '5h10m');
  assert.strictEqual(formatDuration(4 * HOUR_MS + 5 * 60000), '4h05m');
  assert.strictEqual(formatDuration(42 * 60000), '42m');
});

test('message: title, lines, body-only pending', () => {
  const o = [{ pull: pr({ number: 697, repository: { nameWithOwner: 'NinthDecimal/lci-dashboard-frontend' } }), waitedMs: 5 * HOUR_MS + 10 * 60000 }];
  const p = [
    { pull: pr({ number: 665, repository: { nameWithOwner: 'NinthDecimal/mim-dashboard' } }), comments: 2 },
    { pull: pr({ number: 9 }), comments: 0 },
  ];
  const m = message(o, p);
  assert.strictEqual(m.title, 'Review SLA: 1 over 4h, 2 unposted');
  assert.deepStrictEqual(m.body.split('\n'), ['lci-dashboard-frontend#697 5h10m', 'mim-dashboard#665 pending 2 comments', 'repo-a#9 pending summary, no inline comments (Review changes box)']);
});

test('message: caps at 5 lines plus a +N more', () => {
  const o = Array.from({ length: 7 }, (_, i) => ({ pull: pr({ number: i + 1 }), waitedMs: 5 * HOUR_MS }));
  const lines = message(o, []).body.split('\n');
  assert.strictEqual(lines.length, 6);
  assert.strictEqual(lines[5], '+2 more');
});

test('notifyStatus: nothing is sent outside working hours or on a dry run', () => {
  const base = { overdueCount: 1, pendingCount: 0 };
  assert.strictEqual(notifyStatus({ ...base, now: at(9, 12), dryRun: false }), 'yes');
  assert.strictEqual(notifyStatus({ ...base, now: at(9, 18), dryRun: false }), 'off-hours');
  assert.strictEqual(notifyStatus({ ...base, now: at(12, 12), dryRun: false }), 'off-hours');
  assert.strictEqual(notifyStatus({ ...base, now: at(9, 12), dryRun: true }), 'dry-run');
  assert.strictEqual(notifyStatus({ overdueCount: 0, pendingCount: 0, now: at(9, 12), dryRun: false }), 'no');
});

test('parseArgs', () => {
  assert.deepStrictEqual(parseArgs([]), { dryRun: false, now: null });
  assert.deepStrictEqual(parseArgs(['--dry-run', '--now', '2026-12-09T15:00:00Z']), { dryRun: true, now: '2026-12-09T15:00:00Z' });
  assert.throws(() => parseArgs(['--nope']), /unknown argument/);
  assert.throws(() => parseArgs(['--now']), /needs a value/);
  assert.throws(() => parseArgs(['--now', 'garbage']), /can't parse/);
});
