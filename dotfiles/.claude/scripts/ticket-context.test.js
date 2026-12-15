const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const WRAPPER = path.join(__dirname, 'ticket-context');
const REL = 'skills/team-pr-review/scripts/ticket-context';

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-context-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeScript(file, tag) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `console.log(${JSON.stringify(tag)}, JSON.stringify(process.argv.slice(2)));\n`);
}

function installed(h, body) {
  const file = path.join(h, '.claude/plugins/installed_plugins.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

const run = (h, args = []) => spawnSync(WRAPPER, args, { env: { ...process.env, HOME: h }, encoding: 'utf8' });
const plugin = root => JSON.stringify({ plugins: { 'team-pr-review@presentation-skills': [{ installPath: root }] } });

test('the workspace copy wins over the installed plugin, and args pass through', t => {
  const h = home(t);
  fakeScript(path.join(h, 'Code/presentation/plugins/team-pr-review', REL + '.mts'), 'workspace');
  fakeScript(path.join(h, 'plugin', REL + '.mjs'), 'plugin');
  installed(h, plugin(path.join(h, 'plugin')));
  const r = run(h, ['MF-1', '--workspace', 'x y']);
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout.trim(), 'workspace ["MF-1","--workspace","x y"]');
});

test('no workspace copy → the installed plugin copy', t => {
  const h = home(t);
  fakeScript(path.join(h, 'plugin', REL + '.mjs'), 'plugin');
  installed(h, plugin(path.join(h, 'plugin')));
  assert.match(run(h, ['MF-1']).stdout, /^plugin/);
});

test('neither copy, or an unreadable plugin list → exit 3 with where it looked', t => {
  for (const body of [null, '{oops']) {
    const h = home(t);
    if (body) installed(h, body);
    const r = run(h, ['MF-1']);
    assert.strictEqual(r.status, 3, r.stderr);
    assert.match(r.stderr, /ticket-context not found in: .*Code\/presentation.*ticket-context\.mts .*ticket-context\.mjs/);
  }
});

test('a root with only .mts runs it', t => {
  const h = home(t);
  fakeScript(path.join(h, 'plugin', REL + '.mts'), 'mts');
  installed(h, plugin(path.join(h, 'plugin')));
  assert.match(run(h, ['MF-1']).stdout, /^mts/);
});

test('a root with only .mjs still runs it', t => {
  const h = home(t);
  fakeScript(path.join(h, 'plugin', REL + '.mjs'), 'mjs');
  installed(h, plugin(path.join(h, 'plugin')));
  assert.match(run(h, ['MF-1']).stdout, /^mjs/);
});
