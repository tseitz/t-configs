const { run, tryRun, herdr, ideLockFiles, waitForIdeLock, startAgent } = require('./herdr');
const { PRESENTATION } = require('./roster');

const OUTSIDE_ENV = ['--env', 'T_WORK_FORCE=1'];

function createTab({ workspaceId, dir, label, outside, env = [], nvim = 'nvim .' }) {
  const tabEnv = [...env, ...(outside ? OUTSIDE_ENV : [])];
  const tab = herdr('tab', 'create', '--workspace', workspaceId, '--cwd', dir, '--label', label, ...tabEnv, '--no-focus');
  const nvimPane = tab.root_pane.pane_id;
  const ideIgnore = ideLockFiles();
  run('herdr', ['pane', 'run', nvimPane, nvim]);
  return { tabId: tab.root_pane.tab_id, nvimPane, ideIgnore };
}

// ide: waitForIdeLock options. Claude reads the IDE lock at startup, so the wait comes first.
function addClaudeSplit({ pane, dir, agent, args = [], outside, env = [], ratio = 0.3, ide }) {
  const claudePane = herdr(
    'pane', 'split', pane, '--direction', 'right', '--ratio', String(ratio), '--cwd', dir,
    ...env, ...(outside ? [...OUTSIDE_ENV, '--env', 'CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1'] : []), '--no-focus',
  ).pane.pane_id;
  const ideSeen = ide ? waitForIdeLock(dir, 20000, ide) : null;
  // --add-dir takes several values, so it stays last.
  const ready = startAgent(agent, claudePane, [...args, ...(outside ? ['--add-dir', PRESENTATION] : [])]);
  return { pane: claudePane, ready, ide: ideSeen };
}

function promptAgent(target, text, timeoutMs = 15000) {
  const r = tryRun('herdr', ['agent', 'prompt', target, text, '--wait', '--until', 'working', '--timeout', String(timeoutMs)]);
  return { ok: r.ok, err: r.err };
}

module.exports = { createTab, addClaudeSplit, promptAgent };
