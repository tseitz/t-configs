#!/usr/bin/env node
// WorktreeRemove hook: removes a worktree worktree-create.js made. git refuses a dirty one, and so does this.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { worktreeHome, worktreePath } = require('../lib/git');
const { mainClone, hookBranch } = require('./worktree-create');

function remove({ worktree_path: wt }) {
  const dir = fs.realpathSync.native(wt);
  const clone = mainClone(dir);
  const home = worktreeHome(clone);
  if (path.dirname(dir) !== home) throw new Error(`${dir} is not in ${home}; not removing`);
  const branch = hookBranch(dir);
  if (!branch || worktreePath(clone, branch) !== dir) {
    throw new Error(`worktree-create.js didn't make ${dir}; not removing`);
  }
  execFileSync('git', ['-C', clone, 'worktree', 'remove', dir], { stdio: ['ignore', 2, 'inherit'] });
  if (fs.readdirSync(home).length === 0) fs.rmdirSync(home);
}

if (require.main === module) {
  try {
    remove(JSON.parse(fs.readFileSync(0, 'utf8')));
  } catch (err) {
    process.stderr.write(`worktree-remove: ${err.message}. Clean it up with worktree-prune.js once its branch merges.\n`);
    process.exitCode = 1;
  }
}

module.exports = { remove };
