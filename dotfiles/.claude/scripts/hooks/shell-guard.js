#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const STDIN = /(?:^|[\s<"=])\/dev\/(?:stdin|fd\/0)\b/;
const QUOTED_HEREDOC = /<<(-?)[ \t]*(?:'(\w+)'|"(\w+)"|\\(\w+))[^\n]*\n/g;
const ADD_ALL = /\bgit\s+(?:-C\s+\S+\s+)?add\b[^;&|\n]*?\s(?:-[a-zA-Z]*A[a-zA-Z]*|--all|\.\/?)(?=\s|$|[;&|])/;
const UNTRUST = /\bmise\s+trust\b([^;&|\n]*)/g;

function stripQuotedHeredocs(command) {
  let out = '';
  let from = 0;
  for (const m of command.matchAll(QUOTED_HEREDOC)) {
    if (m.index < from) continue;
    const delim = m[2] ?? m[3] ?? m[4];
    const lines = command.slice(m.index + m[0].length).split('\n');
    const end = lines.findIndex(l => (m[1] ? l.replace(/^\t+/, '') : l) === delim);
    if (end === -1) break;
    out += command.slice(from, m.index);
    from = m.index + m[0].length + lines.slice(0, end + 1).join('\n').length;
  }
  return out + command.slice(from);
}

function expand(arg, cwd) {
  const home = os.homedir();
  const p = arg.replace(/^["']|["']$/g, '').replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
  return path.resolve(cwd, p);
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function untrustedDirs(command, cwd) {
  const dirs = [];
  for (const m of command.matchAll(UNTRUST)) {
    const args = m[1].trim().split(/\s+/).filter(Boolean);
    if (!args.includes('--untrust')) continue;
    const paths = args.filter(a => !a.startsWith('-'));
    if (!paths.length) paths.push('.');
    dirs.push(...paths.filter(a => isDir(expand(a, cwd))));
  }
  return dirs;
}

function deny(reason) {
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
}

function decide(input) {
  const command = String(input.tool_input?.command ?? '');
  const scanned = stripQuotedHeredocs(command);
  const cwd = input.cwd || process.cwd();
  if (STDIN.test(scanned)) {
    return deny(
      'shell-guard: the Bash tool (and the REPL $) has no stdin, so reading /dev/stdin waits forever. ' +
        'Pass the input another way: a heredoc, a file, or base64 as an argument (ssh host "echo <b64> | base64 -d | bash").',
    );
  }
  if (ADD_ALL.test(scanned)) {
    return deny(
      'shell-guard: `git add -A`, `--all` and `git add .` can stage hidden files and other clones as gitlinks. ' +
        'Name each path: git add -- <paths>.',
    );
  }
  const dirs = untrustedDirs(scanned, cwd);
  if (dirs.length) {
    return deny(
      `shell-guard: \`mise trust --untrust\` on a directory (${dirs.join(', ')}) also drops trusts for configs under it, ` +
        'including the global config. To drop one saved trust, delete its link in ~/.local/state/mise/trusted-configs, ' +
        'or untrust the exact config file path.',
    );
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
      console.error(`[shell-guard] ${err.message}`);
      process.exit(1);
    }
    if (output) process.stdout.write(JSON.stringify(output));
  });
}
