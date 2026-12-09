#!/usr/bin/env node
'use strict';

const NAME = /^(?:[A-Za-z_]\w*|\d)/;
const HEREDOC = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\(\w+)|(\w+))/;

function trapAt(text, i) {
  const name = NAME.exec(text.slice(i + 1));
  if (!name) return null;
  const after = text.slice(i + 1 + name[0].length);
  if (/^:[A-Za-z&]/.test(after)) return { found: `$${name[0]}${after.slice(0, 2)}`, literal: `\${${name[0]}}${after.slice(0, 2)}`, zsh: `\${${name[0]}${after.slice(0, 2)}}` };
  if (after[0] === '[') return { found: `$${name[0]}[`, literal: `\${${name[0]}}[`, zsh: `\${${name[0]}[…]}` };
  return null;
}

function scanHeredocBody(body, traps) {
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\') i++;
    else if (body[i] === '$') pushTrap(traps, trapAt(body, i));
  }
}

function pushTrap(traps, trap) {
  if (trap && !traps.some(t => t.found === trap.found)) traps.push(trap);
}

function consumeHeredocs(text, start, pending, traps) {
  let pos = start;
  for (const { delim, quoted, stripTabs } of pending) {
    const bodyStart = pos;
    while (pos < text.length) {
      const end = text.indexOf('\n', pos);
      const lineEnd = end === -1 ? text.length : end;
      const line = text.slice(pos, lineEnd);
      const next = end === -1 ? text.length : end + 1;
      if ((stripTabs ? line.replace(/^\t+/, '') : line) === delim) {
        if (!quoted) scanHeredocBody(text.slice(bodyStart, pos), traps);
        pos = next;
        break;
      }
      pos = next;
    }
  }
  return pos;
}

function findTraps(command) {
  const traps = [];
  const pending = [];
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      continue;
    }
    if (c === '\\') {
      i++;
      continue;
    }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '$') pushTrap(traps, trapAt(command, i));
      continue;
    }
    if (c === "'") quote = "'";
    else if (c === '"') quote = '"';
    else if (c === '$' && command[i + 1] === "'") {
      const close = command.slice(i + 2).search(/(?<!\\)'/);
      i = close === -1 ? command.length : i + 2 + close;
    } else if (c === '$') pushTrap(traps, trapAt(command, i));
    else if (c === '#' && (i === 0 || /[\s;&|(]/.test(command[i - 1]))) {
      const end = command.indexOf('\n', i);
      i = (end === -1 ? command.length : end) - 1;
    } else if (c === '<' && command[i + 1] === '<' && command[i + 2] !== '<') {
      const m = HEREDOC.exec(command.slice(i));
      if (m) {
        pending.push({ delim: m[2] ?? m[3] ?? m[4] ?? m[5], quoted: m[5] === undefined, stripTabs: m[1] === '-' });
        i += m[0].length - 1;
      }
    } else if (c === '\n' && pending.length) {
      i = consumeHeredocs(command, i + 1, pending.splice(0), traps) - 1;
    }
  }
  return traps;
}

function decide(input) {
  const traps = findTraps(String(input.tool_input?.command ?? ''));
  if (!traps.length) return null;
  const fixes = traps.map(t => `\`${t.found}\` → \`${t.literal}\` for the literal text, or \`${t.zsh}\` if you meant the zsh operation`);
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason:
        'zsh-trap-guard: the Bash tool runs zsh, where an unbraced `$name:x` applies a history modifier and `$name[` subscripts, ' +
        `both silently. Brace the name and rerun:\n${fixes.join('\n')}`,
    },
  };
}

module.exports = { findTraps, decide };

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => (raw += chunk));
  process.stdin.on('end', () => {
    let output;
    try {
      output = decide(JSON.parse(raw));
    } catch (err) {
      console.error(`[zsh-trap-guard] ${err.message}`);
      process.exit(1);
    }
    if (output) process.stdout.write(JSON.stringify(output));
  });
}
