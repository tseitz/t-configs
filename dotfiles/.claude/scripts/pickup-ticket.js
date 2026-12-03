#!/usr/bin/env node
/**
 * Picks up a Jira ticket: a herdr tab labelled with its key in the current workspace, on the
 * ticket's branch, nvim left and Claude right running /set-the-table <KEY>.
 *
 * Repo from the ticket's Jira components (repos.json `jiraComponents`), base from `baseBranch`.
 * Every question is asked before anything changes; a non-TTY run that needs an answer exits 2
 * naming the flag that gives it.
 *
 * Usage:
 *   pickup-ticket.js <KEY | Jira URL> [flags]
 *
 *   --repo <name>          skip component matching
 *   --branch <name>        use this branch (skips the multi-match prompt)
 *   --trust-branch         build on commits by others without asking (their install scripts run)
 *   --where clone|worktree switch the main clone, or add a worktree under ~/code/worktrees
 *   --on-dirty stash|wip|drop|worktree|abort
 *   --confirm-drop <KEY>   required with --on-dirty drop off a TTY
 *   --start | --no-start   move a not-started ticket to In Development and assign it to me
 *   --no-brief             start Claude idle
 *   --dry-run              print the decisions; only `git fetch` runs
 *
 * Must run inside herdr, outside the Claude Code sandbox.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline/promises');
const { execFileSync, spawnSync } = require('child_process');
const {
  run, tryRun, runJson, herdr, canonical, within, ideLockFiles, waitForIdeLock, startAgent, ROOT,
} = require('./lib/herdr');

const HOME = os.homedir();
const PRESENTATION = path.join(HOME, 'Code', 'presentation');
const REPOS_JSON = path.join(PRESENTATION, 'repos.json');
const BOOTSTRAP = path.join(__dirname, 'worktree-bootstrap.sh');
const START_STATUS = 'In Development';
const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'of', 'to', 'in', 'on', 'at', 'by', 'from', 'with',
  'into', 'as', 'is', 'are', 'be', 'when', 'every', 'all', 'its', 'it', 'that', 'this',
]);
const IN_PROGRESS_OPS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'];
const CHOICES = ['switch', 'stash', 'wip', 'drop', 'worktree', 'abort'];

class Exit extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function parseArgs(argv) {
  const opts = { target: null, repo: null, branch: null, where: null, onDirty: null, confirmDrop: null, start: null, brief: true, dryRun: false, trustBranch: false };
  const valued = { '--repo': 'repo', '--branch': 'branch', '--where': 'where', '--on-dirty': 'onDirty', '--confirm-drop': 'confirmDrop' };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split(/=(.*)/s, 2);
    if (valued[flag]) {
      const value = inline !== undefined ? inline : argv[++i];
      if (!value) throw new Exit(2, `${flag} needs a value`);
      opts[valued[flag]] = value;
    } else if (flag === '--start') opts.start = true;
    else if (flag === '--no-start') opts.start = false;
    else if (flag === '--no-brief') opts.brief = false;
    else if (flag === '--trust-branch') opts.trustBranch = true;
    else if (flag === '--dry-run') opts.dryRun = true;
    else if (flag === '-h' || flag === '--help') throw new Exit(0, 'Usage: pickup-ticket.js <KEY | Jira URL> [--repo R] [--branch B] [--trust-branch] [--where clone|worktree] [--on-dirty stash|wip|drop|worktree|abort] [--confirm-drop KEY] [--start|--no-start] [--no-brief] [--dry-run]');
    else if (flag.startsWith('-')) throw new Exit(2, `unknown flag ${flag}`);
    else if (opts.target) throw new Exit(2, `one ticket at a time (got ${opts.target} and ${flag})`);
    else opts.target = argv[i];
  }
  if (!opts.target) throw new Exit(2, 'which ticket? pass a key or a Jira URL');
  if (opts.branch && opts.branch.startsWith('-')) throw new Exit(2, '--branch can\'t start with -');
  if (opts.where && !['clone', 'worktree'].includes(opts.where)) throw new Exit(2, '--where is clone or worktree');
  if (opts.onDirty && !CHOICES.includes(opts.onDirty) || opts.onDirty === 'switch') throw new Exit(2, '--on-dirty is stash, wip, drop, worktree or abort');
  return opts;
}

function parseKey(target) {
  const m = target.match(/[?&]selectedIssue=([A-Za-z][A-Za-z0-9]+-\d+)/)
    || target.match(/\/browse\/([A-Za-z][A-Za-z0-9]+-\d+)/)
    || target.match(/^([A-Za-z][A-Za-z0-9]+-\d+)$/);
  if (!m) throw new Exit(2, `can't find a ticket key in "${target}"`);
  return m[1].toUpperCase();
}

function branchName(summary, type, key) {
  const words = (summary || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
    .filter(w => w && !STOPWORDS.has(w))
    .slice(0, 5);
  return `${type === 'Bug' ? 'fix' : 'feat'}/${key}${words.length ? `-${words.join('-')}` : ''}`;
}

function matchRepos(componentIds, roster) {
  const ids = componentIds.map(String);
  return roster.filter(r => (r.jiraComponents || []).some(c => ids.includes(String(c.id))));
}

// refs: `%(refname:short)` of refs/heads and refs/remotes/origin.
function ticketBranches(refs, key) {
  const pattern = new RegExp(`(^|[/_-])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[/_-])`, 'i');
  const found = new Map();
  for (const ref of refs) {
    const remote = ref.startsWith('origin/');
    const name = remote ? ref.slice('origin/'.length) : ref;
    if (!name || name === 'HEAD' || name.startsWith('-') || ref === 'origin' || !pattern.test(name)) continue;
    const entry = found.get(name) || { name, local: false, remote: false };
    entry[remote ? 'remote' : 'local'] = true;
    found.set(name, entry);
  }
  return [...found.values()];
}

function worktreePath(repo, branch) {
  return path.join(ROOT, repo, branch.toLowerCase().replace(/\//g, '-'));
}

function git(dir, ...args) {
  return run('git', ['-C', dir, ...args]);
}

function tryGit(dir, ...args) {
  return tryRun('git', ['-C', dir, ...args]);
}

function shq(value) {
  return /^[A-Za-z0-9._/@:=+-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

function foreignAuthors(dir, range) {
  const me = tryGit(dir, 'config', 'user.email');
  const authors = new Set(git(dir, 'log', '--format=%an <%ae>', range).split('\n').filter(Boolean));
  return [...authors].filter(a => !me.ok || !a.endsWith(`<${me.out}>`));
}

function currentBranch(dir) {
  const r = tryGit(dir, 'symbolic-ref', '--short', '-q', 'HEAD');
  return r.ok && r.out ? r.out : null;
}

function inProgressOp(dir) {
  return IN_PROGRESS_OPS.find(p => fs.existsSync(path.resolve(dir, git(dir, 'rev-parse', '--git-path', p))));
}

function dirtyLines(dir) {
  return execFileSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' }).split('\n').filter(Boolean);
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

function aheadBehind(dir, branch) {
  const [ahead, behind] = git(dir, 'rev-list', '--left-right', '--count', `${branch}...origin/${branch}`).split(/\s+/).map(Number);
  return { ahead, behind };
}

class Prompter {
  constructor() {
    this.tty = Boolean(process.stdin.isTTY);
    this.rl = this.tty ? readline.createInterface({ input: process.stdin, output: process.stderr }) : null;
  }

  async ask(question, flag) {
    if (!this.tty) throw new Exit(2, `${question.trim()} — not a TTY; decide with ${flag}`);
    return (await this.rl.question(question)).trim();
  }

  async choose(title, options, flag, fallback = 0) {
    process.stderr.write(`\n${title}\n`);
    options.forEach((o, i) => process.stderr.write(`  ${i + 1}) ${o.label}${i === fallback ? '  (default)' : ''}\n`));
    for (;;) {
      const answer = await this.ask(`Choose [${fallback + 1}]: `, flag);
      if (!answer) return options[fallback].value;
      const picked = options[Number(answer) - 1];
      if (picked) return picked.value;
    }
  }

  async confirm(question, flag) {
    return /^y(es)?$/i.test(await this.ask(`${question} [y/N] `, flag));
  }

  close() {
    if (this.rl) this.rl.close();
  }
}

function findExisting(key) {
  const tabs = herdr('tab', 'list').tabs;
  const tab = tabs.find(t => t.label === key || (t.label || '').startsWith(`${key} `));
  if (tab) return tab.tab_id;
  const agent = tryRun('herdr', ['agent', 'get', agentName(key)]);
  return agent.ok ? JSON.parse(agent.out).result.agent.tab_id : null;
}

function agentName(key) {
  return `pickup-${key.toLowerCase()}`;
}

function fetchTicket(key) {
  const fields = runJson('acli', ['jira', 'workitem', 'view', key, '--fields', 'summary,issuetype,status,components,assignee', '--json']).fields;
  return {
    summary: fields.summary,
    type: fields.issuetype && fields.issuetype.name,
    status: fields.status && fields.status.name,
    statusCategory: fields.status && fields.status.statusCategory && fields.status.statusCategory.key,
    components: (fields.components || []).map(c => ({ id: String(c.id), name: c.name })),
    assignee: fields.assignee ? { name: fields.assignee.displayName, email: fields.assignee.emailAddress } : null,
  };
}

async function chooseRepo(ticket, roster, opts, ask) {
  if (opts.repo) {
    const entry = roster.find(r => r.name.toLowerCase() === opts.repo.toLowerCase());
    if (!entry) throw new Exit(2, `--repo ${opts.repo} is not in repos.json`);
    return { entry, how: '--repo' };
  }
  const matches = matchRepos(ticket.components.map(c => c.id), roster);
  const names = ticket.components.map(c => c.name).join(', ') || 'none';
  if (matches.length === 1) return { entry: matches[0], how: `component ${names}` };
  const pool = (matches.length ? matches : roster).filter(r => fs.existsSync(path.join(PRESENTATION, r.name, '.git')));
  const why = matches.length ? `component ${names} maps to several repos` : `component ${names} maps to no repo`;
  const entry = await ask.choose(`${why} — which repo?`, pool.map(r => ({ label: r.name, value: r })), '--repo');
  return { entry, how: `picked (${why})` };
}

async function chooseBranch(clone, ticket, key, opts, ask) {
  const refs = git(clone, 'for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin').split('\n').filter(Boolean);
  const candidates = ticketBranches(refs, key);
  if (opts.branch) {
    const local = refs.includes(opts.branch);
    const remote = refs.includes(`origin/${opts.branch}`);
    return { name: opts.branch, local, remote, how: local || remote ? '--branch' : '--branch (new)' };
  }
  let pick;
  if (!candidates.length) return { name: branchName(ticket.summary, ticket.type, key), local: false, remote: false, how: 'new' };
  if (candidates.length === 1) pick = candidates[0];
  else {
    const label = c => `${c.name} (${[c.local && 'local', c.remote && 'origin'].filter(Boolean).join(' + ')})`;
    pick = await ask.choose(`Several branches match ${key}:`, candidates.map(c => ({ label: label(c), value: c })), '--branch');
  }
  return { ...pick, how: pick.local ? 'existing local' : 'existing on origin' };
}

function cloneUsers(clone) {
  const self = process.env.HERDR_PANE_ID;
  const tabs = new Map(herdr('tab', 'list').tabs.map(t => [t.tab_id, t.label]));
  return herdr('pane', 'list').panes
    .filter(p => p.pane_id !== self)
    .filter(p => [p.cwd, p.foreground_cwd].some(c => c && within(canonical(c), clone)))
    .map(p => ({ ...p, tabLabel: tabs.get(p.tab_id) || p.tab_id }));
}

async function chooseWhere(clone, opts, ask) {
  const users = cloneUsers(clone);
  const working = users.some(p => p.agent_status === 'working');
  const dirty = dirtyLines(clone);
  const cur = currentBranch(clone);

  if (!users.length && !dirty.length && opts.where !== 'worktree') return { choice: 'switch', dirty, cur, users };

  let choice = opts.where === 'worktree' ? 'worktree' : opts.onDirty;
  if (!choice && opts.where === 'clone' && !dirty.length) choice = 'switch';

  if (!choice) {
    const lines = [`${path.basename(clone)} is on ${cur || 'a detached HEAD'}.`];
    if (dirty.length) lines.push(`Uncommitted changes:`, ...dirty.slice(0, 15).map(l => `    ${l}`), ...(dirty.length > 15 ? [`    … ${dirty.length - 15} more`] : []));
    for (const p of users) lines.push(`Open in tab "${p.tabLabel}": ${p.terminal_title_stripped || p.terminal_title || 'shell'}${p.agent_status === 'working' ? ' — Claude is WORKING here' : ''}`);
    const options = working
      ? [{ label: 'worktree — leave the clone alone', value: 'worktree' }, { label: 'abort', value: 'abort' }]
      : dirty.length
        ? [
          { label: 'stash the changes, then switch', value: 'stash' },
          ...(cur ? [{ label: `wip commit on ${cur}, then switch`, value: 'wip' }] : []),
          { label: 'worktree — leave the clone as is', value: 'worktree' },
          { label: 'drop the changes, then switch', value: 'drop' },
          { label: 'abort', value: 'abort' },
        ]
        : [
          { label: 'switch the clone anyway', value: 'switch' },
          { label: 'worktree — leave the clone as is', value: 'worktree' },
          { label: 'abort', value: 'abort' },
        ];
    const fallback = users.length ? options.findIndex(o => o.value === 'worktree') : 0;
    choice = await ask.choose(lines.join('\n'), options, dirty.length ? '--on-dirty' : '--where', fallback);
  }

  if (choice === 'abort') throw new Exit(0, 'aborted');
  if (working && choice !== 'worktree') throw new Exit(1, 'Claude is working in the clone — only --where worktree is allowed');
  if (choice === 'wip' && !cur) throw new Exit(1, 'detached HEAD — a wip commit would be orphaned by the switch; use stash or worktree');
  if (['stash', 'wip', 'drop'].includes(choice) && !dirty.length) choice = 'switch';
  if (choice !== 'worktree') {
    const op = inProgressOp(clone);
    if (op) throw new Exit(1, `${path.basename(clone)} has a ${op} in progress — finish or abort it first, or use --where worktree`);
  }
  const dropSnapshot = choice === 'drop' ? await confirmDrop(clone, opts, ask) : null;
  return { choice, dirty, cur, users, dropSnapshot };
}

function dropSnapshot(clone) {
  return JSON.stringify([dirtyLines(clone), git(clone, 'clean', '-nd')]);
}

async function confirmDrop(clone, opts, ask) {
  if (!ask.tty) {
    if (opts.confirmDrop !== opts.key) throw new Exit(2, `drop discards uncommitted work — also pass --confirm-drop ${opts.key}`);
    return dropSnapshot(clone);
  }
  const clean = git(clone, 'clean', '-nd');
  process.stderr.write(`\nThis discards every change above${clean ? ` and deletes:\n${clean}` : ''}\n`);
  const typed = await ask.ask(`Type ${opts.key} to drop them: `, '--confirm-drop');
  if (typed.toUpperCase() !== opts.key) throw new Exit(0, 'aborted — nothing dropped');
  return dropSnapshot(clone);
}

// Setup runs the branch's mise config, Gemfile and install scripts as me.
async function vetIncoming(plan, opts, ask) {
  const { clone, base, branch } = plan;
  const range = !branch.local && branch.remote ? `origin/${base}..origin/${branch.name}`
    : branch.ff ? `${branch.name}..origin/${branch.name}` : null;
  if (!range || opts.trustBranch) return;
  const others = foreignAuthors(clone, range);
  if (!others.length) return;
  const shown = others.slice(0, 3).join(', ') + (others.length > 3 ? ` and ${others.length - 3} more` : '');
  const ok = await ask.confirm(`origin/${branch.name} brings commits by ${shown}. Its mise config, Gemfile and install scripts will run as you. Continue?`, '--trust-branch');
  if (!ok) throw new Exit(0, 'aborted — read the branch first, then rerun with --trust-branch');
}

async function chooseJira(ticket, clone, opts, ask) {
  if (ticket.statusCategory !== 'new' || opts.start === false) return null;
  const me = tryGit(clone, 'config', 'user.email');
  const mine = !ticket.assignee || (me.ok && ticket.assignee.email === me.out);
  const owner = ticket.assignee ? ticket.assignee.name : 'unassigned';
  if (mine) {
    const yes = opts.start || await ask.confirm(`${opts.key} is "${ticket.status}" (${owner}). Move it to ${START_STATUS} and assign it to you? Watchers are notified.`, '--start / --no-start');
    return yes ? { transition: true, assign: !ticket.assignee } : null;
  }
  const move = opts.start || await ask.confirm(`${opts.key} is "${ticket.status}". Move it to ${START_STATUS}?`, '--start / --no-start');
  if (!move) return null;
  const take = ask.tty && await ask.confirm(`It's assigned to ${owner}. Reassign it to you? They are notified.`, '');
  return { transition: true, assign: take };
}

function preflight(plan) {
  const { clone, base, branch } = plan;
  if (!branch.local && !branch.remote && !tryGit(clone, 'rev-parse', '--verify', '-q', `origin/${base}`).ok) {
    throw new Exit(1, `origin/${base} not found after fetch — check baseBranch in repos.json`);
  }
  if (plan.choice === 'worktree') {
    git(clone, 'worktree', 'prune');
    if (fs.existsSync(plan.dir)) throw new Exit(1, `${plan.dir} already exists and isn't a worktree of ${branch.name}`);
  }
}

function park(plan) {
  const { clone, choice, cur, key } = plan;
  if (choice === 'stash') {
    const back = cur ? shq(cur) : `--detach ${git(clone, 'rev-parse', 'HEAD')}`;
    git(clone, 'stash', 'push', '--include-untracked', '-m', `pickup ${key}: parked ${cur || 'detached HEAD'}`);
    const sha = git(clone, 'rev-parse', 'stash@{0}');
    return { did: `stashed ${sha.slice(0, 9)}`, undo: `git -C ${shq(clone)} switch ${back} && git -C ${shq(clone)} stash apply ${sha}` };
  }
  if (choice === 'wip') {
    git(clone, 'add', '-A');
    git(clone, 'commit', '--no-verify', '-q', '-m', `wip: parked for ${key}`);
    return { did: `wip commit on ${cur}`, undo: `git -C ${shq(clone)} switch ${shq(cur)} && git -C ${shq(clone)} reset HEAD~` };
  }
  if (choice === 'drop') {
    if (dropSnapshot(clone) !== plan.dropSnapshot) throw new Error('the clone changed since you confirmed the drop — nothing dropped');
    git(clone, 'reset', '--hard', '-q');
    git(clone, 'clean', '-fdq');
    return { did: 'dropped uncommitted changes', undo: null };
  }
  return null;
}

function checkout(plan) {
  const { clone, base, branch, dir } = plan;
  if (plan.choice === 'worktree') {
    if (branch.local) git(clone, 'worktree', 'add', '-q', dir, branch.name);
    else if (branch.remote) git(clone, 'worktree', 'add', '-q', '--track', '-b', branch.name, dir, `origin/${branch.name}`);
    else git(clone, 'worktree', 'add', '-q', '--no-track', '-b', branch.name, dir, `origin/${base}`);
  } else if (branch.local) git(clone, 'switch', '-q', branch.name);
  else if (branch.remote) git(clone, 'switch', '-q', '--track', `origin/${branch.name}`);
  else git(clone, 'switch', '-q', '--no-track', '-c', branch.name, `origin/${base}`);
}

function bootstrap(plan) {
  const args = plan.choice === 'worktree' ? [] : ['--deps-only'];
  process.stderr.write(`\n── setup (${path.basename(BOOTSTRAP)} ${args.join(' ')}) ──\n`);
  const r = spawnSync(BOOTSTRAP, args, { cwd: plan.dir, stdio: ['ignore', 'inherit', 'inherit'] });
  return r.status === 0 ? 'ok' : `failed (exit ${r.status === null ? r.signal : r.status}) — rerun ${BOOTSTRAP} ${args.join(' ')} in ${plan.dir}`;
}

function startJira(plan) {
  if (!plan.jira) return 'unchanged';
  const done = [];
  if (plan.jira.transition) {
    const r = tryRun('acli', ['jira', 'workitem', 'transition', '--key', plan.key, '--status', START_STATUS, '--yes']);
    if (!r.ok) return `transition to ${START_STATUS} failed: ${r.err}`;
    done.push(`→ ${START_STATUS}`);
  }
  if (plan.jira.assign) {
    const r = tryRun('acli', ['jira', 'workitem', 'assign', '--key', plan.key, '--assignee', '@me', '--yes']);
    if (!r.ok) return `${done.join(', ')}; assign failed: ${r.err}`;
    done.push('assigned to me');
  }
  return done.join(', ');
}

function openTab(plan, opts) {
  const outside = !within(canonical(plan.dir), canonical(PRESENTATION));
  const env = outside ? ['--env', 'T_WORK_FORCE=1'] : [];
  const tab = herdr('tab', 'create', '--workspace', process.env.HERDR_WORKSPACE_ID, '--cwd', plan.dir, '--label', plan.key, ...env, '--no-focus');
  const nvimPane = tab.root_pane.pane_id;
  const ignore = ideLockFiles();
  run('herdr', ['pane', 'run', nvimPane, 'nvim .']);
  const claudePane = herdr(
    'pane', 'split', nvimPane, '--direction', 'right', '--ratio', '0.3', '--cwd', plan.dir,
    ...env, ...(outside ? ['--env', 'CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1'] : []), '--no-focus',
  ).pane.pane_id;

  const result = { tabId: tab.root_pane.tab_id, ide: waitForIdeLock(plan.dir, 20000, { exact: true, ignore }), claude: null };
  const name = agentName(plan.key);
  // --add-dir takes several values, so it stays last.
  const ready = startAgent(name, claudePane, ['--ide', '-n', plan.key, ...(outside ? ['--add-dir', PRESENTATION] : [])]);
  if (!ready) result.claude = 'started but not ready — check its pane (a trust dialog?)';
  else if (!opts.brief) result.claude = 'idle (--no-brief)';
  else {
    const prompted = tryRun('herdr', ['agent', 'prompt', name, `/set-the-table ${plan.key}`, '--wait', '--until', 'working', '--timeout', '15000']);
    result.claude = prompted.ok ? '/set-the-table running' : `/set-the-table not confirmed started: ${prompted.err}`;
  }
  run('herdr', ['tab', 'focus', result.tabId]);
  return result;
}

async function decide(opts, ask) {
  const key = opts.key;
  const ticket = fetchTicket(key);
  const roster = JSON.parse(fs.readFileSync(REPOS_JSON, 'utf8')).repos;
  const { entry, how } = await chooseRepo(ticket, roster, opts, ask);
  const clone = canonical(path.join(PRESENTATION, entry.name));
  if (!fs.existsSync(path.join(clone, '.git'))) throw new Exit(1, `no clone at ${clone}`);

  const fetched = tryGit(clone, 'fetch', '--quiet', '--prune', 'origin');
  if (!fetched.ok) throw new Exit(1, `git fetch failed (${fetched.err}) — not branching from stale refs`);

  const plan = { key, ticket, repo: entry.name, repoHow: how, clone, base: entry.baseBranch, notes: [] };
  plan.branch = await chooseBranch(clone, ticket, key, opts, ask);

  const home = worktreeBranches(clone).find(w => w.branch === plan.branch.name);
  if (home) Object.assign(plan, { choice: 'existing', dir: canonical(home.path) });
  else {
    Object.assign(plan, await chooseWhere(clone, opts, ask));
    plan.dir = plan.choice === 'worktree' ? worktreePath(entry.name, plan.branch.name) : clone;
    if (plan.choice !== 'worktree' && plan.cur && plan.cur !== plan.branch.name) {
      const unpushed = git(clone, 'rev-list', '--count', 'HEAD', '--not', '--remotes=origin');
      if (Number(unpushed)) plan.notes.push(`${plan.cur} has ${unpushed} unpushed commit(s) — still there after the switch`);
    }
  }

  if (plan.branch.local && plan.branch.remote) {
    const { ahead, behind } = aheadBehind(clone, plan.branch.name);
    plan.branch.ff = ahead === 0 && behind > 0 && !(plan.choice === 'existing' && dirtyLines(plan.dir).length);
    if (ahead === 0 && behind > 0 && !plan.branch.ff) plan.notes.push(`${plan.branch.name} is ${behind} behind origin — not fast-forwarded over uncommitted changes`);
    if (ahead && behind) plan.notes.push(`${plan.branch.name} has diverged from origin (${ahead} ahead, ${behind} behind) — left as is`);
    else if (ahead) plan.notes.push(`${plan.branch.name} is ${ahead} commit(s) ahead of origin`);
  }

  await vetIncoming(plan, opts, ask);
  plan.jira = await chooseJira(ticket, clone, opts, ask);
  return plan;
}

function describe(plan) {
  const b = plan.branch;
  return [
    `ticket   ${plan.key} — ${plan.ticket.summary} (${plan.ticket.type}, ${plan.ticket.status})`,
    `repo     ${plan.repo} (${plan.repoHow}), base ${plan.base}`,
    `branch   ${b.name} (${b.how}${b.ff ? ', fast-forward to origin' : ''})`,
    `where    ${plan.dir} (${plan.choice})`,
    `jira     ${plan.jira ? [plan.jira.transition && `→ ${START_STATUS}`, plan.jira.assign && 'assign to me'].filter(Boolean).join(', ') : 'unchanged'}`,
    ...plan.notes.map(n => `note     ${n}`),
  ];
}

async function main(argv) {
  const opts = parseArgs(argv);
  opts.key = parseKey(opts.target);
  if (!process.env.HERDR_SOCKET_PATH || !process.env.HERDR_WORKSPACE_ID) throw new Exit(1, 'not inside herdr (HERDR_SOCKET_PATH / HERDR_WORKSPACE_ID unset)');

  const existing = findExisting(opts.key);
  if (existing) {
    if (!opts.dryRun) run('herdr', ['tab', 'focus', existing]);
    console.log(`${opts.key} already has a tab (${existing})${opts.dryRun ? '' : ' — focused it'}`);
    return 0;
  }

  const ask = new Prompter();
  let plan;
  try {
    plan = await decide(opts, ask);
  } finally {
    ask.close();
  }

  console.log(describe(plan).join('\n'));
  if (opts.dryRun) {
    console.log('dry run — nothing changed');
    return 0;
  }

  preflight(plan);
  let parked = null;
  try {
    if (plan.choice !== 'existing' && plan.choice !== 'worktree') parked = park(plan);
    if (plan.choice !== 'existing') checkout(plan);
    if (plan.branch.ff) git(plan.dir, 'merge', '--ff-only', '-q', `origin/${plan.branch.name}`);
  } catch (err) {
    const undo = parked && parked.undo ? `\nundo: ${parked.undo}` : '';
    throw new Exit(1, `${err.message.split('\n')[0]}${parked ? `\nparked: ${parked.did}` : ''}${undo}`);
  }

  const report = [];
  let failed = false;
  if (parked) report.push(`parked   ${parked.did}${parked.undo ? ` — undo: ${parked.undo}` : ''}`);
  const setup = bootstrap(plan);
  failed = failed || setup !== 'ok';
  const jira = startJira(plan);
  failed = failed || /failed/.test(jira);
  const tab = openTab(plan, opts);
  failed = failed || !tab.ide || !/running|idle/.test(tab.claude);

  console.log(['', `── ${plan.key} ──`, ...describe(plan).slice(1, 4), ...report,
    `setup    ${setup}`,
    `jira     ${jira}`,
    `ide      ${tab.ide ? 'nvim linked' : 'nvim IDE server not seen — run /ide in the Claude pane'}`,
    `claude   ${tab.claude}`,
  ].join('\n'));
  return failed ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => process.exit(code), err => {
    const code = err instanceof Exit ? err.code : 1;
    (code === 0 ? console.log : console.error)(err instanceof Exit ? err.message : err.stack);
    process.exit(code);
  });
}

module.exports = {
  parseArgs, parseKey, shq, foreignAuthors, dropSnapshot, branchName, matchRepos, ticketBranches, worktreePath, worktreeBranches,
  currentBranch, inProgressOp, dirtyLines, aheadBehind, park, checkout, preflight, Exit,
};
