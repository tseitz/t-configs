#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const WORKFLOWS = path.resolve(SCRIPTS, '..', 'workflows');

function flowFor(cwd) {
  const res = spawnSync(path.join(SCRIPTS, 'is-work-repo'), [cwd], { stdio: 'ignore' });
  if (res.error) throw res.error;
  if (res.status === 0) return 'work';
  if (res.status === 1) return 'personal';
  throw new Error(`is-work-repo exited ${res.status} for ${cwd}`);
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const flow = flowFor(input.cwd);
  const text = fs.readFileSync(path.join(WORKFLOWS, `${flow}.md`), 'utf8');
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }),
  );
}

main();
