#!/usr/bin/env node
/**
 * Notifies when a PR has waited on my review past the team SLA, or when I have a pending review
 * I left unposted. Silent outside working hours. Stateless: every run recomputes from GitHub.
 *
 * Usage:
 *   review-sla.js [--dry-run] [--now <iso>]
 *
 *   --dry-run  print what would be reported; never notify
 *   --now      pretend it is this moment (ISO 8601)
 *
 * Run by launchd every 15 minutes through launchd-run.sh.
 */

const { spawnSync } = require('child_process');
const { runJson } = require('./lib/herdr');
const { HOUR_MS, inWorkingHours, workingMs, waitingSince } = require('./lib/review-queue');

const OWNERS = ['NinthDecimal', 'ThinkNear'];
const SLA_MS = 4 * HOUR_MS;
const PENDING_IDLE_MS = 30 * 60 * 1000;
const MAX_LINES = 5;
const PAGE = 100;

const PR_FIELDS = `... on PullRequest {
  number url isDraft createdAt repository { nameWithOwner }
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
  timelineItems(last: 100, itemTypes: [REVIEW_REQUESTED_EVENT, READY_FOR_REVIEW_EVENT]) {
    nodes {
      __typename
      ... on ReviewRequestedEvent { createdAt requestedReviewer { ... on User { login } } }
      ... on ReadyForReviewEvent { createdAt }
    }
  }
  reviews(states: [PENDING], first: 1) { nodes { updatedAt comments(last: 1) { totalCount nodes { updatedAt } } } }
}`;

const scope = OWNERS.map(o => `org:${o}`).join(' ');
const search = (alias, qualifier) => `${alias}: search(type: ISSUE, first: ${PAGE}, query: "is:pr is:open ${qualifier} ${scope}") {
    issueCount
    nodes { ${PR_FIELDS} }
  }`;
const QUERY = `query {
  viewer { login }
  ${search('requested', 'review-requested:@me')}
  ${search('reviewed', 'reviewed-by:@me')}
  ${search('authored', 'author:@me')}
}`;

function parseArgs(argv) {
  const opts = { dryRun: false, now: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--now') opts.now = argv[++i];
    else if (arg.startsWith('--now=')) opts.now = arg.slice('--now='.length);
    else throw new Error(`unknown argument ${arg}`);
  }
  if (opts.now === undefined) throw new Error('--now needs a value');
  if (opts.now !== null && Number.isNaN(Date.parse(opts.now))) throw new Error(`--now: can't parse "${opts.now}"`);
  return opts;
}

function formatDuration(ms) {
  const minutes = Math.floor(ms / 60000);
  const h = Math.floor(minutes / 60);
  return h ? `${h}h${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`;
}

const prKey = pull => `${pull.repository.nameWithOwner}#${pull.number}`;
const shortName = pull => `${pull.repository.nameWithOwner.split('/')[1]}#${pull.number}`;

function overdue(pulls, me, now) {
  return pulls
    .map(pull => {
      const since = waitingSince(pull, me);
      return since === null ? null : { pull, waitedMs: workingMs(since, now) };
    })
    .filter(entry => entry && entry.waitedMs > SLA_MS)
    .sort((a, b) => b.waitedMs - a.waitedMs);
}

function stalePending(pulls, now) {
  const found = [];
  for (const pull of pulls) {
    const review = pull.reviews.nodes[0];
    if (!review) continue;
    const comments = review.comments.nodes.map(c => Date.parse(c.updatedAt));
    const idleMs = now - Math.max(Date.parse(review.updatedAt), ...comments);
    if (idleMs > PENDING_IDLE_MS) found.push({ pull, idleMs, comments: review.comments.totalCount });
  }
  return found.sort((a, b) => b.idleMs - a.idleMs);
}

function pendingLabel(comments) {
  return comments ? `pending ${comments} comment${comments === 1 ? '' : 's'}` : 'pending summary, no inline comments (Review changes box)';
}

function message(overdueList, pendingList) {
  const parts = [];
  if (overdueList.length) parts.push(`${overdueList.length} over ${SLA_MS / HOUR_MS}h`);
  if (pendingList.length) parts.push(`${pendingList.length} unposted`);
  const lines = [
    ...overdueList.map(e => `${shortName(e.pull)} ${formatDuration(e.waitedMs)}`),
    ...pendingList.map(e => `${shortName(e.pull)} ${pendingLabel(e.comments)}`),
  ];
  const shown = lines.slice(0, MAX_LINES);
  if (lines.length > MAX_LINES) shown.push(`+${lines.length - MAX_LINES} more`);
  return { title: `Review SLA: ${parts.join(', ')}`, body: shown.join('\n') };
}

function notifyStatus({ overdueCount, pendingCount, now, dryRun }) {
  if (dryRun) return 'dry-run';
  if (!inWorkingHours(now)) return 'off-hours';
  return overdueCount + pendingCount ? 'yes' : 'no';
}

function notify({ title, body }) {
  const result = spawnSync('osascript', [
    '-e', 'on run argv',
    '-e', 'display notification (item 2 of argv) with title (item 1 of argv)',
    '-e', 'end run',
    title, body,
  ], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`osascript exited ${result.status}: ${(result.stderr || '').trim()}`);
}

function fetchQueue() {
  const response = runJson('gh', ['api', 'graphql', '-f', `query=${QUERY}`]);
  if (!response.data) throw new Error(`graphql: ${JSON.stringify(response.errors)}`);
  if (response.errors) console.error(`review-sla: warning: partial graphql result: ${JSON.stringify(response.errors)}`);
  const { data } = response;
  const byKey = new Map();
  for (const alias of ['requested', 'reviewed', 'authored']) {
    if (data[alias].issueCount > PAGE) {
      console.error(`review-sla: warning: ${alias} search has ${data[alias].issueCount} PRs, only the first ${PAGE} were checked`);
    }
    for (const pull of data[alias].nodes) if (pull.number && !byKey.has(prKey(pull))) byKey.set(prKey(pull), pull);
  }
  return { me: data.viewer.login, pulls: [...byKey.values()] };
}

function main(opts) {
  const now = opts.now ? Date.parse(opts.now) : Date.now();
  const { me, pulls } = fetchQueue();
  const late = overdue(pulls, me, now);
  const pending = stalePending(pulls, now);
  const msg = message(late, pending);
  const status = notifyStatus({ overdueCount: late.length, pendingCount: pending.length, now, dryRun: opts.dryRun });

  let failure = null;
  if (status === 'yes') {
    try {
      notify(msg);
    } catch (err) {
      failure = err;
    }
  }
  console.log(`review-sla: checked ${pulls.length}, overdue ${late.length}, pending ${pending.length}, notified ${failure ? 'no' : status}`);
  for (const e of late) console.log(`  overdue ${shortName(e.pull)} ${formatDuration(e.waitedMs)} ${e.pull.url}`);
  for (const e of pending) console.log(`  ${pendingLabel(e.comments)} ${shortName(e.pull)} idle ${formatDuration(e.idleMs)} ${e.pull.url}`);
  if (failure) {
    console.error(`review-sla: notification failed: ${failure.message}`);
    return 1;
  }
  return 0;
}

if (require.main === module) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`review-sla: ${err.message}`);
    process.exit(2);
  }
  try {
    process.exit(main(opts));
  } catch (err) {
    console.error(`review-sla: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  parseArgs, formatDuration, overdue, stalePending, message, notifyStatus, SLA_MS, PENDING_IDLE_MS,
};
