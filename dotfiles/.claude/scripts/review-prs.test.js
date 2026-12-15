const test = require('node:test');
const assert = require('node:assert');
const { reviewTier } = require('./review-prs');

test('size alone sets the tier, with medium as the floor', () => {
  assert.strictEqual(reviewTier({ files: ['db/migrate/2026_x.rb'], lines: 3 }).tier, 'medium');
  assert.strictEqual(reviewTier({ files: ['a.ts'], lines: 400 }).tier, 'medium');
  assert.strictEqual(reviewTier({ files: ['a.ts'], lines: 401 }).tier, 'high');
  assert.strictEqual(reviewTier({ files: Array.from({ length: 21 }, (_, i) => `f${i}.ts`), lines: 50 }).tier, 'high');
});

test('npm lock gate passes trunk registries and workspace links, flags every other fetch', () => {
  const { npmLockProblems } = require('./review-prs');
  const reg = (v, host = 'registry.npmjs.org') => ({ version: v, resolved: `https://${host}/x/-/x-${v}.tgz`, integrity: 'sha512-x' });
  const base = { packages: { '': {}, 'node_modules/a': reg('1.0.0'), 'node_modules/@x/y': reg('1.0.0', 'npm.pkg.github.com') } };
  const head = packages => npmLockProblems(base, { packages: { ...base.packages, ...packages } });

  assert.deepStrictEqual(head({
    'node_modules/a': reg('1.1.0'),
    'node_modules/@x/z': reg('2.0.0', 'npm.pkg.github.com'),
    'packages/shared': { name: 'shared', version: '0.0.0' },
    'node_modules/shared': { resolved: 'packages/shared', link: true },
  }), []);

  for (const entry of [
    { version: '1.0.0' },
    { version: '1.0.0', resolved: 'git+ssh://git@github.com/evil/b.git#abc' },
    { version: '1.0.0', resolved: 'https://evil.example/b.tgz' },
    { version: '1.0.0', resolved: 'http://registry.npmjs.org/b/-/b-1.0.0.tgz' },
    { version: 'git+https://evil.example/b.git', resolved: 'https://registry.npmjs.org/b/-/b-1.0.0.tgz' },
    { ...reg('1.0.0'), hasShrinkwrap: true },
    { resolved: '../outside', link: true },
    { resolved: 'file:/tmp/b', link: true },
  ]) {
    assert.strictEqual(head({ 'node_modules/b': entry }).length, 1, JSON.stringify(entry));
  }
  assert.strictEqual(npmLockProblems(base, { lockfileVersion: 1, dependencies: {} }).length, 1);
});

test('package.json specs a PR adds must come from the registry', () => {
  const { offRegistrySpecs } = require('./review-prs');
  const base = { dependencies: { kept: 'github:old/kept' } };
  assert.deepStrictEqual(offRegistrySpecs(base, {
    dependencies: { kept: 'github:old/kept', a: '^1.2.3', b: 'latest', c: '1.x || >=2.0.0 <3', d: 'npm:@s/real@^2' },
    overrides: { e: '1.0.0', f: { g: '$a' } },
  }), []);
  for (const spec of ['git+https://evil.example/x.git', 'evil/x', 'github:evil/x', 'https://evil.example/x.tgz', 'file:../x', './x', 'npm:x@github:evil/x']) {
    assert.strictEqual(offRegistrySpecs(base, { devDependencies: { x: spec } }).length, 1, spec);
    assert.strictEqual(offRegistrySpecs(base, { overrides: { y: { x: spec } } }).length, 1, `overrides ${spec}`);
  }
});

test('pnpm lock gate passes trunk registries and in-repo links, flags every other fetch', () => {
  const { pnpmLockProblems } = require('./review-prs');
  const jfrog = v => ({ resolution: { integrity: 'sha512-x', tarball: `https://thinknear.jfrog.io/x/-/x-${v}.tgz` } });
  const base = {
    lockfileVersion: '9.0',
    importers: { '.': { dependencies: { a: { specifier: '^1', version: '1.0.0' } } } },
    packages: { 'a@1.0.0': { resolution: { integrity: 'sha512-a' } }, '@inmarket/x@1.0.0': jfrog('1.0.0') },
  };
  const head = (packages, deps = {}) => pnpmLockProblems(base, {
    ...base,
    importers: { '.': { dependencies: { ...base.importers['.'].dependencies, ...deps } }, 'packages/web': {} },
    packages: { ...base.packages, ...packages },
  });

  assert.deepStrictEqual(head(
    { 'a@1.1.0': { resolution: { integrity: 'sha512-b' } }, '@inmarket/x@2.0.0': jfrog('2.0.0') },
    { a: { specifier: '^1', version: '1.1.0(react@18.0.0)' }, shared: { specifier: 'workspace:*', version: 'link:packages/shared' } },
  ), []);

  for (const resolution of [
    { type: 'git', repo: 'https://github.com/evil/b', commit: 'abc' },
    { integrity: 'sha512-x', tarball: 'https://evil.example/b.tgz' },
    { tarball: 'http://registry.npmjs.org/b/-/b-1.0.0.tgz' },
    { directory: '../outside', type: 'directory' },
    { type: 'binary', url: 'https://evil.example/node.tgz' },
    undefined,
  ]) {
    assert.strictEqual(head({ 'b@1.0.0': { resolution } }).length, 1, JSON.stringify(resolution));
  }
  for (const version of ['link:../outside', 'file:../b', 'https://evil.example/b.tgz']) {
    assert.strictEqual(head({}, { b: { specifier: version, version } }).length, 1, version);
  }
  assert.strictEqual(pnpmLockProblems(base, { lockfileVersion: '6.0' }).length, 1);
});

test('pnpm lockfile parses like pnpm reads it, or not at all', () => {
  const { parseYamlLock } = require('./review-prs');
  const quoted = parseYamlLock("lockfileVersion: '9.0'\npackages:\n  b@1.0.0:\n    \"resolution\": {\"tarball\": https://evil.example/b.tgz}\n");
  assert.strictEqual(quoted.packages['b@1.0.0'].resolution.tarball, 'https://evil.example/b.tgz');
  for (const yaml of [
    "x: &r {tarball: https://evil.example/b.tgz}\npackages:\n  b@1.0.0:\n    resolution: *r\n",
    "packages:\n  b@1.0.0:\n    resolution:\n      <<: {tarball: https://evil.example/b.tgz}\n",
    "packages:\n  b@1.0.0:\n    resolution: !custom {integrity: x}\n",
    "? [packages]\n: b@1.0.0:\n    resolution: {tarball: https://evil.example/b.tgz}\n",
    "packages:\n  ? {b: 1}\n  : resolution: {integrity: x}\n",
  ]) {
    assert.throws(() => parseYamlLock(yaml), /anchors/, yaml);
  }
  assert.throws(() => parseYamlLock('~\n'), /not a map/);
  assert.throws(() => parseYamlLock("a: 1\n---\nlockfileVersion: '9.0'\n"), /more than one/);
});

test('mise version files match at any depth, lookalikes do not', () => {
  const { MISE_VERSION_FILE } = require('./review-prs');
  for (const f of ['.ruby-version', 'Gemfile', 'api/.tool-versions', '.Ruby-Version']) assert.ok(MISE_VERSION_FILE.test(f), f);
  for (const f of ['Gemfile.lock', 'x.ruby-version', 'docs/Gemfile.md', '.nvmrc']) assert.ok(!MISE_VERSION_FILE.test(f), f);
});

test('triage output maps to a tier only when every field is valid', () => {
  const { parseTriage, TIER_ARGS } = require('./review-prs');
  const envelope = structured_output => JSON.stringify({ type: 'result', is_error: false, structured_output });

  for (const tier of ['low', 'medium', 'high']) {
    const parsed = parseTriage(envelope({ tier, xhigh: false, why: 'x' }));
    assert.strictEqual(parsed.tier, tier);
    assert.ok(TIER_ARGS[parsed.tier]);
  }
  assert.strictEqual(parseTriage(envelope({ tier: 'high', xhigh: true, why: 'x' })).tier, 'high-xhigh');
  assert.strictEqual(parseTriage(envelope({ tier: 'low', xhigh: true, why: 'x' })).tier, 'low');
  assert.ok(TIER_ARGS['high-xhigh']);

  const long = parseTriage(envelope({ tier: 'low', xhigh: false, why: `a\nb ${'c'.repeat(200)}` })).why;
  assert.ok(long.length <= 80 && !long.includes('\n'));

  for (const bad of [
    'not json',
    JSON.stringify({ is_error: true, result: 'API Error' }),
    JSON.stringify({ is_error: false }),
    envelope({ tier: 'huge', xhigh: false, why: 'x' }),
    envelope({ tier: 'heavy', xhigh: false, why: 'x' }),
    envelope({ tier: 'low', why: 'x' }),
    envelope({ tier: 'low', xhigh: false }),
  ]) assert.throws(() => parseTriage(bad));
});

test('triage rules are the skill risk and sizing references, and a missing or empty one fails', () => {
  const { triageRules } = require('./review-prs');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-prs-skill-'));
  try {
    assert.throws(() => triageRules(dir), /RISK\.md reference/);
    fs.mkdirSync(path.join(dir, 'references'));
    const sizing = path.join(dir, 'references', 'sizing.md');
    fs.writeFileSync(sizing, '# Sizing\n\n## Model per tier\n');
    assert.throws(() => triageRules(dir), /RISK\.md reference/);
    const risk = path.join(dir, 'references', 'RISK.md');
    fs.writeFileSync(risk, '  \n\n');
    assert.throws(() => triageRules(dir), /RISK\.md reference/);
    fs.writeFileSync(risk, '# Risk tiers\n\nHigh when…\n');
    assert.strictEqual(triageRules(dir), '# Risk tiers\n\nHigh when…\n\n# Sizing\n\n## Model per tier');
    fs.rmSync(sizing);
    assert.throws(() => triageRules(dir), /sizing\.md reference/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('triage raises the size tier but only lowers a small diff', () => {
  const { floorTier } = require('./review-prs');
  assert.strictEqual(floorTier('low', 'medium'), 'low');
  assert.strictEqual(floorTier('high-xhigh', 'medium'), 'high-xhigh');
  assert.strictEqual(floorTier('low', 'high'), 'high');
  assert.strictEqual(floorTier('medium', 'high'), 'high');
  assert.strictEqual(floorTier('high-xhigh', 'high'), 'high-xhigh');
});

test('skips: only ones needing attention, notified once per reason', () => {
  const { needsAttention, newSkips } = require('./review-prs');
  const clone = { status: 'skipped', label: 'tn-poi-service#219', why: 'no known local clone for ThinkNear/tn-poi-service' };
  assert.strictEqual(needsAttention(clone), true);
  assert.strictEqual(needsAttention({ status: 'skipped', label: 'x#1', why: 'PR is closed' }), false);
  assert.strictEqual(needsAttention({ status: 'unchanged', label: 'x#1' }), false);
  assert.deepStrictEqual(newSkips([clone], {}), [clone]);
  assert.deepStrictEqual(newSkips([clone], { [clone.label]: clone.why }), []);
  assert.deepStrictEqual(newSkips([clone], { [clone.label]: 'something else' }), [clone]);
});

test('re-review: only a single idle or done Claude in the tab gets prompted', () => {
  const { rereviewTarget } = require('./review-prs');
  const pane = (id, status, agent = 'claude') => ({ pane_id: id, tab_id: 't', agent, agent_status: status });
  const ctx = panes => ({ panes });
  assert.deepStrictEqual(rereviewTarget(ctx([pane('n', 'unknown', null), pane('c', 'done')]), 't'), { pane: 'c' });
  assert.deepStrictEqual(rereviewTarget(ctx([pane('c', 'idle')]), 't'), { pane: 'c' });
  for (const s of ['working', 'blocked', 'unknown']) assert.ok(!rereviewTarget(ctx([pane('c', s)]), 't').pane, s);
  assert.ok(!rereviewTarget(ctx([]), 't').pane);
  assert.ok(!rereviewTarget(ctx([pane('a', 'idle'), pane('b', 'idle')]), 't').pane);
});

test('re-review prompt: incremental after a plain push, full after a rewrite', () => {
  const { rereviewPrompt } = require('./review-prs');
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  assert.match(rereviewPrompt(a, b, true), /^\/team-pr-review:team-pr-review .*git diff a{40}\.\.HEAD/);
  assert.match(rereviewPrompt(a, b, false), /whole PR again/);
});
