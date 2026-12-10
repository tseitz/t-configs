#!/usr/bin/env node
/**
 * Routes new review feedback on my open PRs into /receiving-pr-review, where the branch already
 * lives if it can: an idle Claude on the branch gets prompted, a tab on the branch without one gets
 * one, and a branch checked out nowhere gets a worktree and a tab in the herdr workspace "main".
 * Anything it won't do unattended becomes a herdr notification instead.
 *
 * Usage:
 *   receive-reviews.js [--dry-run] [--baseline] [--pr <url | owner/repo#n | repo#n>]
 *
 *   --dry-run   print each decision; change nothing, state included
 *   --baseline  mark all current feedback handled and fire nothing — first run, or after state loss
 *   --pr        route this PR now, ignoring state and the debounce
 *
 * Run by launchd every 10 minutes through launchd-run.sh. Needs the herdr socket, outside the
 * Claude Code sandbox.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { run, tryRun, runJson, herdr, canonical, within, errorText } = require('./lib/herdr');
const { createTab, addClaudeSplit, promptAgent } = require('./lib/agent-tab');
const { worktreeBranches, worktreePath } = require('./lib/git');
const {
  loadRoster, resolveClone, trunkOf, jiraKey, changedFiles, CLAUDE_CONFIG, PRESENTATION,
} = require('./lib/roster');
const { withLock } = require('./lib/lock');

const HOME = os.homedir();
const STATE_FILE = path.join(HOME, '.local', 'state', 'receive-reviews.json');
const WORKSPACE_LABEL = 'main';
const OWNERS = ['NinthDecimal', 'ThinkNear'];
// A reviewer's follow-up comments within this window join the same walkthrough.
const DEBOUNCE_MS = 10 * 60 * 1000;
const BOOTSTRAP = path.join(__dirname, 'worktree-bootstrap.sh');
const INSTALL_TIMEOUT_MS = 180000;
const PROMPT = n => `/receiving-pr-review --pr ${n}`;
const PR_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      title state headRefName headRefOid isCrossRepository url
      reviews(last: 50) { nodes { author { login __typename } state submittedAt body comments { totalCount } } }
      comments(last: 50) { nodes { author { login __typename } createdAt body } }
      reviewThreads(last: 100) { nodes { isResolved comments(last: 1) { nodes { author { login __typename } createdAt } } } }
    }
  }
}`;

function parseArgs(argv) {
  const opts = { dryRun: false, baseline: false, pr: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--baseline') opts.baseline = true;
    else if (arg === '--pr') opts.pr = argv[++i];
    else if (arg.startsWith('--pr=')) opts.pr = arg.slice('--pr='.length);
    else throw new Error(`unknown argument ${arg}`);
  }
  if (opts.pr === undefined) throw new Error('--pr needs a value');
  if (opts.baseline && opts.pr) throw new Error('--baseline and --pr don\'t mix');
  return opts;
}

function parseTarget(target, roster) {
  let m = target.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/) || target.match(/^([^/#\s]+)\/([^/#\s]+)#(\d+)$/);
  if (m) return { owner: m[1], repo: m[2], number: Number(m[3]) };
  m = target.match(/^([^/#\s]+)#(\d+)$/);
  const entry = m && roster.find(r => r.name.toLowerCase() === m[1].toLowerCase());
  if (entry) return { owner: entry.org, repo: entry.name, number: Number(m[2]) };
  throw new Error(`can't parse PR "${target}"`);
}

const prId = pr => `${pr.owner}/${pr.repo}#${pr.number}`;

function isBot(author) {
  return !author || author.__typename === 'Bot' || /\[bot\]$/i.test(author.login || '');
}

// Thread replies arrive as reviews too, so reviews + top-level comments cover every reply.
function actionableItems(pull, me) {
  const items = [];
  for (const r of pull.reviews.nodes) {
    if (!r.submittedAt || isBot(r.author) || r.author.login === me) continue;
    if (!['COMMENTED', 'CHANGES_REQUESTED', 'APPROVED'].includes(r.state)) continue;
    if (!(r.body || '').trim() && !(r.comments && r.comments.totalCount)) continue;
    items.push({ at: r.submittedAt, who: r.author.login, kind: r.state.toLowerCase(), body: r.body || '' });
  }
  for (const c of pull.comments.nodes) {
    if (isBot(c.author) || c.author.login === me || !(c.body || '').trim()) continue;
    items.push({ at: c.createdAt, who: c.author.login, kind: 'comment', body: c.body });
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

function pendingItems(items, handledThrough) {
  return handledThrough ? items.filter(i => i.at > handledThrough) : items;
}

function waitingOnMe(pull, pending, me, handledThrough) {
  const open = pull.reviewThreads.nodes.filter(t => {
    const last = t.comments.nodes[t.comments.nodes.length - 1];
    return !t.isResolved && last && !isBot(last.author) && last.author.login !== me
      && (!handledThrough || last.createdAt > handledThrough);
  });
  if (open.length) return { waiting: true, why: `${open.length} open thread(s) awaiting your reply` };
  if (pending.some(i => i.kind === 'changes_requested')) return { waiting: true, why: 'changes requested' };
  if (pending.some(i => i.kind === 'commented' && i.body.trim())) return { waiting: true, why: 'review with a summary' };
  return { waiting: false, why: 'nothing waiting on you' };
}

function snippet(pending) {
  const i = [...pending].reverse().find(p => p.body.trim()) || pending[pending.length - 1];
  const text = i.body.replace(/\s+/g, ' ').trim();
  return `${i.who} ${i.kind.replace('_', ' ')}${text ? `: ${text.length > 120 ? `${text.slice(0, 117)}...` : text}` : ''}`;
}

function settled(pending, now, debounceMs = DEBOUNCE_MS) {
  return pending.length > 0 && now - Date.parse(pending[pending.length - 1].at) >= debounceMs;
}

function loadState(file = STATE_FILE) {
  if (!fs.existsSync(file)) throw new Error(`no state at ${file} — run with --baseline once`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`state at ${file} is unreadable (${err.message}) — fix it or rerun with --baseline`);
  }
}

function saveState(state, file = STATE_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/**
 * Where a walkthrough goes, from a snapshot of herdr and git. Pure.
 * checkout: { dir, inMainClone } | null · pickup: the pickup-<key> agent | null ·
 * panes: every herdr pane, cwd canonicalised.
 */
function decideRoute({ checkout, pickup, panes, promptedAgent }) {
  if (!checkout) return { action: 'worktree' };
  const { dir, inMainClone } = checkout;
  const here = p => within(p.cwd, dir);
  const panesIn = panes.filter(here);
  const claudeIn = panesIn.filter(p => p.agent === 'claude');

  let candidates;
  if (pickup && here(pickup)) candidates = [pickup];
  // pickup-ticket --where clone switches the main clone under Claudes already running there.
  else if (inMainClone) {
    if (claudeIn.length) return { action: 'notify', why: 'Claude is open in the main clone, but no pickup tab owns this branch' };
    candidates = [];
  } else candidates = claudeIn;

  if (candidates.length > 1) return { action: 'notify', why: `${candidates.length} Claudes on this branch — pick one` };
  if (candidates.length === 1) {
    const target = candidates[0];
    if (promptedAgent && promptedAgent === target.pane_id) return { action: 'notify', why: 'new round while a walkthrough may be open there', pane: target.pane_id };
    if (target.agent_status !== 'idle') return { action: 'notify', why: `Claude there is ${target.agent_status}`, pane: target.pane_id };
    if (target.focused) return { action: 'notify', why: 'you are in that pane', pane: target.pane_id };
    return { action: 'prompt', pane: target.pane_id };
  }
  if (!inMainClone && panesIn.length) return { action: 'add-claude', pane: panesIn[0].pane_id, tabId: panesIn[0].tab_id };
  return { action: 'new-tab' };
}

function names({ key, repo, number, agentTaken, labelTaken }) {
  const pickupName = key && `pickup-${key.toLowerCase()}`;
  const suffix = `-${number}`;
  // herdr agent names: lowercase, max 32 chars.
  const fallback = `receive-${repo.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`.slice(0, 32 - suffix.length) + suffix;
  const agent = pickupName && !agentTaken(pickupName) ? pickupName : fallback;
  const label = !key ? `${repo}#${number}` : labelTaken(key) ? `${key} ${repo}#${number}` : key;
  return { agent, label };
}

function cleanupVerdict({ prState, exists, dirty, lostCommits, working }) {
  if (prState === 'OPEN') return { remove: false };
  if (!exists) return { remove: false, forget: true };
  if (working) return { remove: false, why: 'Claude is working there' };
  if (dirty) return { remove: false, why: 'uncommitted changes' };
  if (lostCommits) return { remove: false, why: 'commits that never reached the PR' };
  return { remove: true };
}

function printable(text) {
  return String(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, '?').slice(0, 300);
}

function herdrSnapshot() {
  const workspaces = herdr('workspace', 'list').workspaces;
  const panes = [];
  const tabs = [];
  for (const w of workspaces) {
    for (const p of herdr('pane', 'list', '--workspace', w.workspace_id).panes) {
      const cwd = p.foreground_cwd || p.cwd;
      panes.push({ ...p, cwd: cwd ? canonical(cwd) : '' });
    }
    tabs.push(...herdr('tab', 'list', '--workspace', w.workspace_id).tabs);
  }
  return { workspaces, panes, tabs };
}

function agentByName(name) {
  const r = tryRun('herdr', ['agent', 'get', name]);
  if (!r.ok) return null;
  const a = JSON.parse(r.out).result.agent;
  return { ...a, cwd: canonical(a.foreground_cwd || a.cwd) };
}

function notify(title, body) {
  const r = tryRun('herdr', ['notification', 'show', printable(title), '--body', printable(body)]);
  return r.ok ? null : `notification failed: ${r.err}`;
}

function fetchPull(pr) {
  return runJson('gh', [
    'api', 'graphql', '-f', `query=${PR_QUERY}`, '-f', `owner=${pr.owner}`, '-f', `repo=${pr.repo}`, '-F', `number=${pr.number}`,
  ]).data.repository.pullRequest;
}

function findMine() {
  const hits = runJson('gh', [
    'search', 'prs', '--author=@me', '--state=open', ...OWNERS.flatMap(o => ['--owner', o]),
    '--limit', '100', '--json', 'repository,number',
  ]);
  return hits.map(h => {
    const [owner, repo] = h.repository.nameWithOwner.split('/');
    return { owner, repo, number: h.number };
  });
}

function git(dir, ...args) {
  return run('git', ['-C', dir, ...args]);
}

function claudeConfigChanged(dir, trunk) {
  const { files, symlinks } = changedFiles(dir, git(dir, 'merge-base', `origin/${trunk}`, 'HEAD'));
  return [...files.filter(f => CLAUDE_CONFIG.some(re => re.test(f))), ...symlinks.map(f => `${f} (symlink)`)];
}

function claudeSettings(dir) {
  const file = path.join(git(dir, 'rev-parse', '--absolute-git-dir'), 'receive-settings.json');
  // A new worktree path re-asks to approve .mcp.json servers, and that dialog eats the prompt.
  const mcpJson = path.join(dir, '.mcp.json');
  let servers = [];
  if (fs.existsSync(mcpJson)) {
    try {
      servers = Object.keys(JSON.parse(fs.readFileSync(mcpJson, 'utf8')).mcpServers || {});
    } catch (err) {
      throw new Error(`.mcp.json unreadable (${err.message}) — Claude not started in ${dir}`);
    }
  }
  fs.writeFileSync(file, `${JSON.stringify({ disabledMcpjsonServers: servers }, null, 2)}\n`);
  return file;
}

function addWorktree(ctx) {
  const { clone, head, trunk, dir } = ctx;
  git(clone, 'fetch', '--quiet', 'origin', head, trunk);
  git(clone, 'worktree', 'prune');
  if (fs.existsSync(dir)) throw new Error(`${dir} exists but isn't a worktree on ${head}`);
  if (tryRun('git', ['-C', clone, 'rev-parse', '--verify', '-q', `refs/heads/${head}`]).ok) {
    // Commit emails are forgeable; only what my own clone already holds is trusted.
    const trusted = tryRun('git', ['-C', clone, 'merge-base', '--is-ancestor', `origin/${head}`, `refs/heads/${head}`]).ok;
    const [ahead, behind] = git(clone, 'rev-list', '--left-right', '--count', `${head}...origin/${head}`).split(/\s+/).map(Number);
    git(clone, 'worktree', 'add', '-q', dir, head);
    if (behind && !ahead) git(dir, 'merge', '--ff-only', '-q', `origin/${head}`);
    return { trusted };
  }
  git(clone, 'worktree', 'add', '-q', '--track', '-b', head, dir, `origin/${head}`);
  return { trusted: false };
}

function bootstrap(dir, untrusted) {
  const args = untrusted ? ['--untrusted'] : [];
  const r = spawnSync(BOOTSTRAP, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], timeout: INSTALL_TIMEOUT_MS });
  if (r.status === 0) return `bootstrap${untrusted ? ' --untrusted' : ''} ok`;
  return `bootstrap${untrusted ? ' --untrusted' : ''} failed (${r.status === null ? r.signal || 'timeout' : `exit ${r.status}`}) — rerun ${BOOTSTRAP} ${args.join(' ')} in ${dir}`;
}

function startAndPrompt({ pane, dir, n, label, agent, outside, ide, notes }) {
  const { pane: claudePane, ready, ide: ideSeen } = addClaudeSplit({
    pane, dir, agent, outside, ide, args: ['--ide', '-n', label, '--settings', claudeSettings(dir)],
  });
  if (!ideSeen) notes.push('nvim IDE server not seen — run /ide in the Claude pane');
  if (!ready) {
    notes.push(`Claude started but not ready (a dialog?) — check pane ${claudePane}, then run ${PROMPT(n)}`);
    return { handled: false, pane: claudePane };
  }
  const p = promptAgent(agent, PROMPT(n));
  if (!p.ok) notes.push(`prompt not confirmed: ${p.err}`);
  return { handled: p.ok, pane: claudePane };
}

function route(pr, pull, entry, env, opts) {
  const { roster, snap } = env;
  const head = pull.headRefName;
  if (head.startsWith('-')) return { status: 'notify', why: `branch "${head}" starts with "-" — not routed` };
  const key = jiraKey(pull.title, head);
  const resolved = resolveClone(pr, roster);
  if (!resolved) return { status: 'notify', why: 'no local clone for this repo' };
  const clone = canonical(resolved.clone);
  const home = worktreeBranches(clone).find(w => w.branch === head);
  const checkout = home ? { dir: canonical(home.path), inMainClone: canonical(home.path) === clone } : null;
  const pickup = key ? agentByName(`pickup-${key.toLowerCase()}`) : null;
  const decision = decideRoute({ checkout, pickup, panes: snap.panes, promptedAgent: entry.promptedAgent });
  const notes = [];

  if (decision.action === 'notify') return { status: 'notify', why: decision.why };
  if (decision.action === 'prompt') {
    if (opts.dryRun) return { status: 'would prompt', why: `pane ${decision.pane}` };
    const p = promptAgent(decision.pane, PROMPT(pr.number));
    if (!p.ok) return { status: 'notify', why: `prompt not confirmed: ${p.err}` };
    return { status: 'prompted', why: `pane ${decision.pane}`, handled: true, promptedAgent: decision.pane };
  }

  const trunk = trunkOf(pr, roster);
  const dir = checkout ? checkout.dir : canonical(worktreePath(pr.repo, head));
  const outside = resolved.work && !within(dir, canonical(PRESENTATION));
  const tabLabels = new Set(snap.tabs.map(t => t.label));
  const named = names({ key, repo: pr.repo, number: pr.number, agentTaken: n => Boolean(agentByName(n)), labelTaken: l => tabLabels.has(l) });

  if (opts.dryRun) {
    const where = decision.action === 'add-claude' ? `split tab ${decision.tabId}` : decision.action === 'new-tab' ? `new tab "${named.label}" at ${dir}` : `worktree ${dir} + new tab "${named.label}"`;
    return { status: `would ${decision.action}`, why: where };
  }

  let createdWorktree = null;
  let trusted = true;
  if (decision.action === 'worktree') {
    ({ trusted } = addWorktree({ clone, head, trunk, dir }));
    createdWorktree = dir;
  }
  const base = { createdWorktree, notes };
  try {
    return openAndStart({ ...base, pr, decision, dir, trusted, trunk, outside, named, snap });
  } catch (err) {
    return { ...base, status: 'failed', why: errorText(err) };
  }
}

function openAndStart({ createdWorktree, notes, pr, decision, dir, trusted, trunk, outside, named, snap }) {
  const base = { createdWorktree, notes };
  if (createdWorktree) notes.push(bootstrap(dir, !trusted));
  if (!trusted) {
    const blocked = claudeConfigChanged(dir, trunk);
    if (blocked.length) return { ...base, status: 'notify', why: `origin has commits I don't, changing ${blocked.join(', ')} — Claude not started in ${dir}` };
  }

  let pane = decision.pane;
  let tabId = decision.tabId;
  let ide = { exact: true };
  if (decision.action !== 'add-claude') {
    const workspace = snap.workspaces.find(w => w.label === WORKSPACE_LABEL);
    if (!workspace) return { ...base, status: 'failed', why: `no herdr workspace labelled "${WORKSPACE_LABEL}"` };
    const tab = createTab({ workspaceId: workspace.workspace_id, dir, label: named.label, outside });
    pane = tab.nvimPane;
    tabId = tab.tabId;
    snap.tabs.push({ tab_id: tabId, label: named.label });
    ide = { exact: true, ignore: tab.ideIgnore };
  }
  const started = startAndPrompt({ pane, dir, n: pr.number, label: named.label, agent: named.agent, outside, ide, notes });
  return {
    ...base,
    status: started.handled ? 'started' : 'notify',
    why: `${named.label} (${tabId})${started.handled ? '' : ' — Claude needs a look'}`,
    handled: started.handled,
    promptedAgent: started.pane,
    tabId,
    label: named.label,
  };
}

function cleanup(state, snap, opts, lines) {
  for (const [id, entry] of Object.entries(state.prs)) {
    if (!entry.createdWorktree) continue;
    const [, owner, repo, number] = id.match(/^([^/]+)\/([^#]+)#(\d+)$/);
    const dir = entry.createdWorktree;
    try {
      const pr = JSON.parse(run('gh', ['pr', 'view', number, '-R', `${owner}/${repo}`, '--json', 'state,headRefOid']));
      if (pr.state === 'OPEN') continue;
      const exists = fs.existsSync(path.join(dir, '.git'));
      const verdict = cleanupVerdict({
        prState: pr.state,
        exists,
        working: snap.panes.some(p => within(p.cwd, dir) && p.agent === 'claude' && p.agent_status === 'working'),
        dirty: exists && git(dir, 'status', '--porcelain') !== '',
        lostCommits: exists && !tryRun('git', ['-C', dir, 'merge-base', '--is-ancestor', 'HEAD', pr.headRefOid]).ok,
      });
      if (verdict.forget) {
        if (!opts.dryRun) delete state.prs[id];
        continue;
      }
      if (!verdict.remove) {
        if (entry.keptWhy !== verdict.why) lines.push({ status: 'kept', label: id, why: `${dir}: ${verdict.why}` });
        if (!opts.dryRun) entry.keptWhy = verdict.why;
        continue;
      }
      if (opts.dryRun) {
        lines.push({ status: 'would clean', label: id, why: dir });
        continue;
      }
      const tab = entry.tabId && snap.tabs.find(t => t.tab_id === entry.tabId && t.label === entry.label);
      if (tab) run('herdr', ['tab', 'close', tab.tab_id]);
      const clone = path.dirname(git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
      git(clone, 'worktree', 'remove', dir);
      delete state.prs[id];
      lines.push({ status: 'cleaned', label: id, why: `PR ${pr.state.toLowerCase()}, removed ${dir}` });
    } catch (err) {
      lines.push({ status: 'failed', label: id, why: `cleanup: ${errorText(err)}` });
    }
  }
}

function printLine(r) {
  console.log([`  ${r.status.padEnd(13)} ${printable(r.label)}`, r.why && printable(r.why)].filter(Boolean).join('  '));
  for (const note of r.notes || []) if (note) console.log(`                - ${printable(note)}`);
}

function main(opts) {
  const me = run('gh', ['api', 'user', '--jq', '.login']);
  const roster = loadRoster();
  const prs = opts.pr ? [parseTarget(opts.pr, roster)] : findMine();
  const now = Date.now();

  if (opts.baseline) {
    const state = { prs: {} };
    for (const pr of prs) {
      const items = actionableItems(fetchPull(pr), me);
      state.prs[prId(pr)] = { handledThrough: items.length ? items[items.length - 1].at : null };
      console.log(`  baselined     ${prId(pr)}  ${items.length} item(s) marked handled`);
    }
    if (!opts.dryRun) saveState(state);
    console.log(`receive-reviews: baselined ${prs.length} open PR(s)${opts.dryRun ? ' (dry run, not saved)' : ''}`);
    return 0;
  }

  let state;
  try {
    state = loadState();
  } catch (err) {
    notify('receive-reviews stopped', err.message);
    throw err;
  }
  state.prs = state.prs || {};
  const snap = herdrSnapshot();
  const env = { roster, snap };
  const lines = [];
  let failed = 0;

  for (const pr of prs) {
    const id = prId(pr);
    const entry = state.prs[id] || { handledThrough: null };
    try {
      const pull = fetchPull(pr);
      const pending = opts.pr ? actionableItems(pull, me) : pendingItems(actionableItems(pull, me), entry.handledThrough);
      if (!pending.length) continue;
      const newest = pending[pending.length - 1].at;
      const who = [...new Set(pending.map(i => i.who))].join(', ');
      if (!opts.pr && !settled(pending, now)) {
        lines.push({ status: 'waiting', label: id, why: `${pending.length} item(s) from ${who}, settling` });
        continue;
      }
      const verdict = waitingOnMe(pull, pending, me, entry.handledThrough);
      if (!opts.pr && !verdict.waiting) {
        lines.push({ status: 'notify', label: id, why: `${verdict.why} — ${snippet(pending)}` });
        if (!opts.dryRun) {
          notify(`Review on ${id}`, snippet(pending));
          Object.assign(entry, { handledThrough: newest, notifiedFor: null });
          state.prs[id] = entry;
        }
        continue;
      }
      if (pull.isCrossRepository) {
        lines.push({ status: 'notify', label: id, why: 'fork PR — not routed' });
        if (!opts.dryRun && entry.notifiedFor !== newest) {
          notify(`Review on ${id}`, `${who} — fork PR, open it yourself`);
          entry.notifiedFor = newest;
        }
        state.prs[id] = entry;
        continue;
      }

      const result = route(pr, pull, entry, env, opts);
      lines.push({ ...result, label: id });
      if (opts.dryRun) continue;
      if (result.createdWorktree) entry.createdWorktree = result.createdWorktree;
      if (result.tabId) Object.assign(entry, { tabId: result.tabId, label: result.label });
      if (result.handled) {
        Object.assign(entry, { handledThrough: newest, notifiedFor: null, promptedAgent: result.promptedAgent });
        const err = notify(`Review on ${id}`, `${who} — ${result.status} /receiving-pr-review (${result.why})`);
        if (err) result.notes = [...(result.notes || []), err];
      } else if (entry.notifiedFor !== newest) {
        const err = notify(`Review on ${id}`, `${who} — ${result.why}`);
        if (err) result.notes = [...(result.notes || []), err];
        entry.notifiedFor = newest;
      }
      if (result.status === 'failed') failed++;
      state.prs[id] = entry;
    } catch (err) {
      failed++;
      lines.push({ status: 'failed', label: id, why: errorText(err) });
    }
  }

  if (!opts.pr) cleanup(state, snap, opts, lines);
  if (!opts.dryRun) saveState(state);
  console.log(`receive-reviews${opts.dryRun ? ' (dry run)' : ''}: ${prs.length} open PR(s)`);
  lines.forEach(printLine);
  return failed ? 1 : 0;
}

if (require.main === module) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`receive-reviews: ${err.message}`);
    process.exit(2);
  }
  withLock('receive-reviews', () => main(opts)).then(code => process.exit(code || 0), err => {
    console.error(`receive-reviews: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  parseArgs, parseTarget, isBot, actionableItems, pendingItems, waitingOnMe, snippet, settled, loadState, saveState, decideRoute, names, cleanupVerdict, DEBOUNCE_MS,
};
