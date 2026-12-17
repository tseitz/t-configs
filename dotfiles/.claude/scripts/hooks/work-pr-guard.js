#!/usr/bin/env node
'use strict';

const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { segments } = require('./pr-description-guard');

const IS_WORK_REPO = path.resolve(__dirname, '..', 'is-work-repo');
const SKIP_PREFIX = new Set(['command', 'env', 'time', 'exec', 'nohup', '!', '{']);
const PR_URL = /github\.com\/([^/\s]+\/[^/\s]+)\/pull\/\d+/;
const CREATE_VALUE_FLAGS = new Set(['-t', '--title', '-b', '--body', '-F', '--body-file', '-B', '--base', '-H', '--head',
  '-r', '--reviewer', '-a', '--assignee', '-l', '--label', '-m', '--milestone', '-p', '--project', '-T', '--template',
  '--recover']);
const SHELL_EXPANSION = /[$`*?{~]/;

function isWork(args) {
  const res = spawnSync(IS_WORK_REPO, args, { stdio: 'ignore' });
  if (res.error) throw res.error;
  if (res.status === 0) return true;
  if (res.status === 1) return false;
  throw new Error(`is-work-repo exited ${res.status} for ${args.join(' ')}`);
}

function ghPr(words) {
  let i = 0;
  const repos = [];
  while (i < words.length && (/^[A-Za-z_]\w*=/.test(words[i]) || SKIP_PREFIX.has(words[i]) || (i > 0 && words[i].startsWith('-')))) {
    if (words[i].startsWith('GH_REPO=')) repos.push(words[i].slice('GH_REPO='.length));
    i++;
  }
  if (words[i]?.split('/').pop() !== 'gh') return null;
  const rest = words.slice(i + 1);
  const args = [];
  for (let j = 0; j < rest.length; j++) {
    const w = rest[j];
    if (w === '-R' || w === '--repo') repos.push(rest[++j] ?? '');
    else if (w.startsWith('--repo=')) repos.push(w.slice('--repo='.length));
    else args.push(w);
  }
  const firstPositional = args.findIndex(w => !w.startsWith('-'));
  if (args[firstPositional] !== 'pr') return null;
  const flags = args.slice(firstPositional + 2);
  repos.push(...flags.map(f => PR_URL.exec(f)?.[1]).filter(Boolean));
  return { action: args[firstPositional + 1], flags, repos };
}

function verdict({ action, flags }) {
  if (action === 'create' || action === 'new') {
    const standalone = flags.filter((f, k) => !CREATE_VALUE_FLAGS.has(flags[k - 1]));
    if (standalone.some(f => f === '--draft' || f === '-d' || f === '--draft=true')) return null;
    return ['deny', 'work-pr-guard: in a work repo every PR opens as a draft. Rerun with --draft.'];
  }
  if (action === 'ready' && !flags.includes('--undo')) {
    return ['deny', 'work-pr-guard: in a work repo I mark PRs ready myself. Leave it as a draft.'];
  }
  if (action === 'merge') return ['ask', 'work-pr-guard: merging a work PR needs my OK.'];
  return null;
}

function decide(input) {
  const command = String(input.tool_input?.command ?? '');
  let cwd = input.cwd || process.cwd();
  const envRepos = process.env.GH_REPO ? [process.env.GH_REPO] : [];
  for (const words of segments(command)) {
    if (words[0] === 'export') {
      envRepos.push(...words.filter(w => w.startsWith('GH_REPO=')).map(w => w.slice('GH_REPO='.length)));
      continue;
    }
    if (words[0] === 'cd') {
      const dir = words.slice(1).find(w => !w.startsWith('-'));
      if (dir) cwd = path.resolve(cwd, dir.replace(/^~(?=\/|$)/, os.homedir()));
      continue;
    }
    const pr = ghPr(words);
    const v = pr && verdict(pr);
    if (!v) continue;
    const repos = [...envRepos, ...pr.repos];
    if (repos.some(r => !r || SHELL_EXPANSION.test(r))) {
      v[0] = 'ask';
      v[1] = 'work-pr-guard: the repo is a shell expression, so it may be a work repo. ' + v[1];
    } else if (!isWork([cwd]) && !repos.some(r => isWork(['--repo', r]))) continue;
    const [permissionDecision, permissionDecisionReason] = v;
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason } };
  }
  return null;
}

module.exports = { decide };

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => (raw += chunk));
  process.stdin.on('end', () => {
    let output;
    try {
      output = decide(JSON.parse(raw));
    } catch (err) {
      output = {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'ask',
          permissionDecisionReason: `work-pr-guard failed (${err.message}), so it can't tell whether this is a work PR.`,
        },
      };
    }
    if (output) process.stdout.write(JSON.stringify(output));
  });
}
