#!/usr/bin/env node
/**
 * Syncs a session's custom title with its herdr tab label. Tab -> session only lands on the next
 * prompt: sessionTitle hook output is the sole way in. `synced` = last agreed name; the side that
 * differs changed, session wins a tie. Tabs with two Claude panes are skipped, or they'd fight.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { herdr } = require('../lib/herdr');

const MAX_STDIN = 1024 * 1024;
const STATE_DIR = path.join(os.homedir(), '.claude', 'herdr-title-sync');
const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

function pushTab(title, tabLabel) {
  return title === tabLabel ? { synced: title } : { tab: title, synced: title };
}

// No state yet means this is the session's first look: adopt, don't propagate the tab's default label.
function decide(event, { sessionTitle, tabLabel, synced }) {
  if (synced === undefined) return sessionTitle ? pushTab(sessionTitle, tabLabel) : { synced: tabLabel };
  if (sessionTitle && sessionTitle !== synced) return pushTab(sessionTitle, tabLabel);
  if (event === 'UserPromptSubmit' && tabLabel && tabLabel !== synced) {
    return { session: tabLabel, synced: tabLabel };
  }
  return { synced };
}

// session_name also carries the auto-generated title; only a /rename or --name writes custom-title.
function latestCustomTitle(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return undefined;
  const text = fs.readFileSync(transcriptPath, 'utf8');
  const at = text.lastIndexOf('"type":"custom-title"');
  if (at < 0) return undefined;
  const end = text.indexOf('\n', at);
  return JSON.parse(text.slice(text.lastIndexOf('\n', at) + 1, end < 0 ? undefined : end)).customTitle;
}

function soleClaudeTab(paneId, panes) {
  const own = panes.find(p => p.pane_id === paneId);
  if (!own) return null;
  const others = panes.filter(p => p.tab_id === own.tab_id && p.pane_id !== paneId && p.agent === 'claude');
  return others.length ? null : own.tab_id;
}

function stateFile(sessionId) {
  return path.join(STATE_DIR, `${path.basename(sessionId)}.json`);
}

function readSynced(sessionId) {
  const file = stateFile(sessionId);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).synced : undefined;
}

function writeSynced(sessionId, synced) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(stateFile(sessionId), JSON.stringify({ synced }));
}

function prune(dir = STATE_DIR, now = Date.now()) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory() && now - stat.mtimeMs > PRUNE_AFTER_MS) fs.rmSync(file, { force: true });
  }
}

function run(raw, { statusline = false, env = process.env } = {}) {
  if (!env.HERDR_ENV || !env.HERDR_PANE_ID) return '';
  const input = JSON.parse(raw);
  if (!input.session_id) return '';
  const event = statusline ? 'statusline' : input.hook_event_name;
  if (event === 'SessionStart') prune();

  const tabId = soleClaudeTab(env.HERDR_PANE_ID, herdr('pane', 'list').panes);
  if (!tabId) return '';
  const tabLabel = herdr('tab', 'get', tabId).tab.label;
  const sessionTitle = statusline
    ? (input.session_name && input.session_name === latestCustomTitle(input.transcript_path) ? input.session_name : undefined)
    : input.session_title;

  const result = decide(event, { sessionTitle, tabLabel, synced: readSynced(input.session_id) });
  if (result.tab) herdr('tab', 'rename', tabId, result.tab);
  writeSynced(input.session_id, result.synced);
  if (!result.session) return '';
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', sessionTitle: result.session } });
}

module.exports = { decide, latestCustomTitle, soleClaudeTab, prune, run };

if (require.main === module) {
  let data = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    if (data.length < MAX_STDIN) data += chunk.substring(0, MAX_STDIN - data.length);
  });
  process.stdin.on('end', () => {
    try {
      process.stdout.write(run(data, { statusline: process.argv.includes('--statusline') }));
      process.exit(0);
    } catch (err) {
      console.error(`[herdr-title-sync] ${err.message}`);
      process.exit(1);
    }
  });
}
