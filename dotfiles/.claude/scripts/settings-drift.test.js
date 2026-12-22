const test = require('node:test');
const assert = require('node:assert');
const { findHookDrift, applyHookDrift } = require('./settings-drift');

const hook = (command) => ({ type: 'command', command });

const base = {
  hooks: {
    PreToolUse: [
      { matcher: 'Bash', hooks: [hook('guard.js'), hook('shared.js')] },
      { matcher: 'Agent', hooks: [hook('router.js')] },
    ],
    SessionStart: [{ hooks: [hook('pin.js')] }],
  },
};

test('reports only base hooks the machine lacks, ignoring machine-only extras', () => {
  const live = {
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [hook('shared.js'), hook('local-only.js')] }],
      SessionStart: [{ hooks: [hook('pin.js')] }],
    },
  };
  const drift = findHookDrift(live, base);
  assert.deepEqual(drift.map((d) => [d.path, d.missing]), [['hooks.PreToolUse', ['guard.js', 'router.js']]]);
});

test('a hook under another event does not count as present', () => {
  const live = { hooks: { PostToolUse: [{ hooks: [hook('pin.js')] }] } };
  assert.ok(findHookDrift(live, base).some((d) => d.path === 'hooks.SessionStart'));
});

test('apply joins a group with the same matcher, else adds one, and then nothing drifts', () => {
  const live = {
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [hook('local-only.js')] }] },
  };
  applyHookDrift(live, findHookDrift(live, base));

  const bash = live.hooks.PreToolUse.find((g) => g.matcher === 'Bash');
  assert.deepEqual(bash.hooks.map((h) => h.command), ['local-only.js', 'guard.js', 'shared.js']);
  assert.deepEqual(live.hooks.PreToolUse.find((g) => g.matcher === 'Agent').hooks, [hook('router.js')]);
  assert.deepEqual(live.hooks.SessionStart, [{ hooks: [hook('pin.js')] }]);
  assert.deepEqual(findHookDrift(live, base), []);
});

const { findMarketplaceFlagDrift, applyMarketplaceFlagDrift } = require('./settings-drift');

const mpBase = {
  extraKnownMarketplaces: {
    a: { source: { repo: 'x/a' }, autoUpdate: true },
    b: { source: { repo: 'x/b' }, autoUpdate: true },
    c: { source: { repo: 'x/c' }, autoUpdate: true },
    d: { source: { repo: 'x/d' } },
  },
};

test('marketplace autoUpdate: fills only an absent flag on a marketplace the machine has', () => {
  const live = {
    extraKnownMarketplaces: {
      a: { source: { repo: 'x/a' } },
      b: { source: { repo: 'x/b' }, autoUpdate: false },
      d: { source: { repo: 'x/d' } },
    },
  };
  const drift = findMarketplaceFlagDrift(live, mpBase);
  assert.deepEqual(drift.map((d) => [d.path, d.missing]), [['extraKnownMarketplaces.*.autoUpdate', ['a']]]);

  applyMarketplaceFlagDrift(live, mpBase, drift);
  assert.equal(live.extraKnownMarketplaces.a.autoUpdate, true);
  assert.equal(live.extraKnownMarketplaces.b.autoUpdate, false);
  assert.ok(!('c' in live.extraKnownMarketplaces));
  assert.deepEqual(findMarketplaceFlagDrift(live, mpBase), []);
});

const fs = require('node:fs');
const path = require('node:path');
const { RETIRED_KEYS, findRetiredKeys, removeRetiredKeys, readBaseline } = require('./settings-drift');

test('retired keys: reports and removes only the ones present', () => {
  const live = { env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', KEEP: 'x' }, model: 'opus' };
  const found = findRetiredKeys(live);
  assert.deepEqual(found, ['env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']);
  removeRetiredKeys(live, found);
  assert.deepEqual(live, { env: { KEEP: 'x' }, model: 'opus' });
  assert.deepEqual(findRetiredKeys({}), []);
});

test('retired keys: the baseline never carries one, or a sync would re-add it', () => {
  assert.deepEqual(findRetiredKeys(readBaseline()), []);
});

test('retired keys: every Claude env var .zshrc sets or unsets is listed', () => {
  const zshrc = fs.readFileSync(path.join(__dirname, '..', '..', '.zshrc'), 'utf8');
  const body = zshrc.slice(zshrc.indexOf('t_work_context() {'), zshrc.indexOf('\n}\n', zshrc.indexOf('t_work_context() {')));
  const names = [...body.matchAll(/(?:export|unset)\s+([A-Z_][A-Z0-9_ =]*)/g)]
    .flatMap((m) => m[1].split(/\s+/))
    .map((w) => w.split('=')[0])
    .filter((n) => n && n !== 'T_WORK');
  assert.ok(names.length >= 4, `parsed ${names.join(',')}`);
  for (const n of names) assert.ok(RETIRED_KEYS.includes(`env.${n}`), `env.${n} missing from RETIRED_KEYS`);
});

const os = require('node:os');
const { spawnSync } = require('node:child_process');

const runDrift = (mode, live) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-drift-'));
  const target = path.join(dir, 'settings.json');
  try {
    fs.writeFileSync(target, JSON.stringify(live));
    fs.chmodSync(target, 0o600);
    const { stdout, status } = spawnSync(process.execPath, [path.join(__dirname, 'settings-drift.js'), mode], {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_SETTINGS_DRIFT_TARGET: target },
    });
    return { stdout, status, live: JSON.parse(fs.readFileSync(target, 'utf8')), mode: fs.statSync(target).mode & 0o777 };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('modelSettings: a missing model is reported and synced, a local effort is kept', () => {
  const baseline = readBaseline();
  const [kept, dropped] = Object.keys(baseline.modelSettings);
  const live = { ...baseline, modelSettings: { [kept]: { effortLevel: 'local' } } };

  const check = runDrift('--check', live);
  assert.equal(check.status, 1);
  assert.match(check.stdout, new RegExp(`modelSettings missing: .*${dropped}`));

  const applied = runDrift('--apply', live);
  assert.deepEqual(applied.live.modelSettings, { ...baseline.modelSettings, [kept]: { effortLevel: 'local' } });
});

for (const mode of ['--seed', '--apply']) {
  test(`${mode} keeps the settings file private`, () => {
    const result = runDrift(mode, { modelSettings: {} });
    assert.notDeepEqual(result.live, { modelSettings: {} });
    assert.equal(result.mode, 0o600);
  });
}
