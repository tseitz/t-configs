#!/usr/bin/env node
'use strict';

const MARKER = 'PR_DESCRIPTION_SKILL';
const BODY_FLAGS = new Set(['--body', '-b', '--body-file', '-F']);
const GLOBAL_FLAGS_WITH_VALUE = new Set(['-R', '--repo']);
const HEREDOC = /^<<-?[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?(\w+))/;

function segments(command) {
  const out = [];
  let words = [];
  let word = null;
  let quote = null;
  const pendingHeredocs = [];
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endSegment = () => {
    endWord();
    if (words.length) out.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"') word += command[++i] ?? '';
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      word = word ?? '';
    } else if (c === '\\') {
      word = (word ?? '') + (command[++i] ?? '');
    } else if (c === '#' && word === null) {
      const end = command.indexOf('\n', i);
      i = (end === -1 ? command.length : end) - 1;
    } else if (c === '<' && command[i + 1] === '<' && command[i + 2] !== '<') {
      const m = HEREDOC.exec(command.slice(i));
      if (m) {
        endWord();
        pendingHeredocs.push(m[1] ?? m[2] ?? m[3]);
        i += m[0].length - 1;
      } else word = (word ?? '') + c;
    } else if (c === '\n') {
      endSegment();
      for (const delim of pendingHeredocs.splice(0)) {
        let pos = i + 1;
        while (pos < command.length) {
          const end = command.indexOf('\n', pos);
          const line = command.slice(pos, end === -1 ? command.length : end);
          pos = end === -1 ? command.length : end + 1;
          if (line.replace(/^\t+/, '') === delim) break;
        }
        i = pos - 1;
      }
    } else if (';&|()'.includes(c)) {
      endSegment();
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      word = (word ?? '') + c;
    }
  }
  endSegment();
  return out;
}

function needsSkill(words) {
  let i = 0;
  let marked = false;
  while (i < words.length && (/^[A-Za-z_]\w*=/.test(words[i]) || words[i] === 'command' || words[i] === 'env')) {
    if (words[i] === `${MARKER}=1`) marked = true;
    i++;
  }
  if (marked || words[i]?.split('/').pop() !== 'gh') return false;
  i++;
  while (words[i]?.startsWith('-')) i += GLOBAL_FLAGS_WITH_VALUE.has(words[i]) ? 2 : 1;
  const [sub, action, ...rest] = words.slice(i);
  if (sub !== 'pr') return false;
  if (action === 'create' || action === 'new') return true;
  return action === 'edit' && rest.some(w => BODY_FLAGS.has(w.split('=')[0]) || /^-[bF]./.test(w));
}

function decide(input) {
  const command = String(input.tool_input?.command ?? '');
  if (!segments(command).some(needsSkill)) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason:
        'pr-description-guard: a PR body is about to be written. Load the pr-description skill, ' +
        `check the body against it, then rerun with ${MARKER}=1 in front of gh.`,
    },
  };
}

module.exports = { segments, decide };

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => (raw += chunk));
  process.stdin.on('end', () => {
    let output;
    try {
      output = decide(JSON.parse(raw));
    } catch (err) {
      console.error(`[pr-description-guard] ${err.message}`);
      process.exit(1);
    }
    if (output) process.stdout.write(JSON.stringify(output));
  });
}
