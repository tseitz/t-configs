const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decide, latestCustomTitle, soleClaudeTab, prune } = require('./herdr-title-sync');

test('first look adopts the tab label instead of renaming the session to it', () => {
  assert.deepStrictEqual(decide('UserPromptSubmit', { tabLabel: 't-configs' }), { synced: 't-configs' });
});

test('first look with a custom title pushes it to the tab', () => {
  assert.deepStrictEqual(
    decide('SessionStart', { sessionTitle: 'MF-1', tabLabel: '12' }),
    { tab: 'MF-1', synced: 'MF-1' },
  );
});

test('first look where both already agree renames nothing', () => {
  assert.deepStrictEqual(decide('SessionStart', { sessionTitle: 'MF-1', tabLabel: 'MF-1' }), { synced: 'MF-1' });
});

test('a session rename pushes to the tab', () => {
  assert.deepStrictEqual(
    decide('statusline', { sessionTitle: 'new', tabLabel: 'old', synced: 'old' }),
    { tab: 'new', synced: 'new' },
  );
});

test('a tab rename becomes the session title on the next prompt', () => {
  assert.deepStrictEqual(
    decide('UserPromptSubmit', { sessionTitle: 'old', tabLabel: 'new', synced: 'old' }),
    { session: 'new', synced: 'new' },
  );
});

test('the statusline never renames the session', () => {
  assert.deepStrictEqual(decide('statusline', { tabLabel: 'new', synced: 'old' }), { synced: 'old' });
});

test('when both changed, the session wins', () => {
  assert.deepStrictEqual(
    decide('UserPromptSubmit', { sessionTitle: 'mine', tabLabel: 'theirs', synced: 'old' }),
    { tab: 'mine', synced: 'mine' },
  );
});

test('nothing changed renames nothing', () => {
  assert.deepStrictEqual(decide('UserPromptSubmit', { sessionTitle: 'a', tabLabel: 'a', synced: 'a' }), { synced: 'a' });
});

test('latestCustomTitle ignores ai-title and takes the last custom-title', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-title-sync-')), 't.jsonl');
  const lines = [
    { type: 'custom-title', customTitle: 'first', sessionId: 's' },
    { type: 'user', message: 'hi' },
    { type: 'custom-title', customTitle: 'second', sessionId: 's' },
    { type: 'ai-title', aiTitle: 'auto', sessionId: 's' },
  ];
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  assert.strictEqual(latestCustomTitle(file), 'second');
  fs.writeFileSync(file, JSON.stringify({ type: 'ai-title', aiTitle: 'auto' }));
  assert.strictEqual(latestCustomTitle(file), undefined);
  assert.strictEqual(latestCustomTitle(path.join(os.tmpdir(), 'missing.jsonl')), undefined);
});

test('soleClaudeTab skips a tab with another Claude pane, ignoring non-Claude panes', () => {
  const panes = [
    { pane_id: 'p1', tab_id: 't1' },
    { pane_id: 'p2', tab_id: 't1', agent: 'claude' },
    { pane_id: 'p3', tab_id: 't2', agent: 'claude' },
    { pane_id: 'p4', tab_id: 't2' },
  ];
  assert.strictEqual(soleClaudeTab('p1', panes), null);
  assert.strictEqual(soleClaudeTab('p3', panes), 't2');
  assert.strictEqual(soleClaudeTab('missing', panes), null);
});

test('prune drops only stale files and survives a directory and a dangling link', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-title-sync-prune-'));
  const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  for (const name of ['stale.json', 'fresh.json']) fs.writeFileSync(path.join(dir, name), '{}');
  fs.utimesSync(path.join(dir, 'stale.json'), old, old);
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.utimesSync(path.join(dir, 'sub'), old, old);
  fs.symlinkSync(path.join(dir, 'nowhere'), path.join(dir, 'dangling'));
  prune(dir);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['dangling', 'fresh.json', 'sub']);
});
