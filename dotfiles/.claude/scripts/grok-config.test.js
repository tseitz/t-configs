const test = require('node:test');
const assert = require('node:assert');
const { findMissing, merge } = require('./grok-config');

const wanted = { blocked: ['a', 'b'], 'skills.disabled': ['x'] };

test('an empty config gets every entry, top-level keys first', () => {
  const out = merge('', wanted);
  assert.equal(out, 'blocked = ["a","b"]\n\n[skills]\ndisabled = ["x"]\n');
  assert.deepEqual(findMissing(out, wanted), []);
});

test('entries added on this machine survive, in the multi-line form Grok writes', () => {
  const out = merge('blocked = [\n    "mine",\n    "a",\n]\n\n[skills]\npaths = ["~/p"]\n', wanted);
  assert.equal(out, 'blocked = ["mine","a","b"]\n\n[skills]\ndisabled = ["x"]\npaths = ["~/p"]\n');
});

test('the same key in another table does not count as present', () => {
  const text = 'blocked = ["a", "b"]\n\n[plugins]\ndisabled = ["x"]\n';
  assert.deepEqual(findMissing(text, wanted), [['skills.disabled', ['x']]]);
  assert.equal(merge(text, wanted), text + '\n[skills]\ndisabled = ["x"]\n');
});

test('a top-level key goes above the first table', () => {
  assert.equal(merge('[skills]\ndisabled = ["x"]\n', wanted), 'blocked = ["a","b"]\n[skills]\ndisabled = ["x"]\n');
});

test('config it cannot read safely is an error, not an overwrite or a false pass', () => {
  for (const text of [
    'blocked = [1]\n',
    '"blocked" = ["z"]\n',
    'skills = { disabled = ["z"] }\n',
    'skills.disabled = ["z"]\n',
    '[ skills ]\ndisabled = ["z"]\n',
    '[skills.extra]\nk = 1\n',
    '[skills]\r\ndisabled = ["z"]\r\n',
    'note = """\nblocked = ["a", "b"]\n"""\n',
  ]) {
    assert.throws(() => merge(text, wanted), /edit it by hand/, text);
    assert.throws(() => findMissing(text, wanted), /edit it by hand/, text);
  }
});