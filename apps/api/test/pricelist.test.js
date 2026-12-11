import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadVersion, findConflicts } from '../src/model/pricelist.js';
import { version, graduated, system } from './_fixture.js';

test('a version loads and its rules come back in a deterministic order', () => {
  const v = loadVersion(version({
    rules: [
      graduated('z-rule', [{ upTo: null, rate: '0.01' }]),
      graduated('a-rule', [{ upTo: null, rate: '0.02' }], { layer: 'campaign' }),
    ],
  }));
  // Highest precedence first, then id. Nothing depends on the order they were written in.
  assert.deepEqual(v.rules.map((r) => r.id), ['a-rule', 'z-rule', 'floor-any']);
  assert.deepEqual(v.rules.map((r) => r.precedence), [300, 100, 50]);
});

test('two price rules at the same precedence that can reach one event are REFUSED', () => {
  // This is the point of conflict detection. Both of these reach a data event in February, both
  // sit in the base layer, and there is no honest way to choose between them -- so the version
  // does not load. A tie resolved by the order of an array works by accident and breaks the day
  // the array is built differently.
  assert.throws(
    () => loadVersion(version({
      rules: [
        graduated('one', [{ upTo: null, rate: '0.01' }]),
        graduated('two', [{ upTo: null, rate: '0.02' }]),
      ],
    })),
    (e) => e.code === 'E_RULE_CONFLICT' && /precedence 100/.test(e.why),
  );
});

test('the same two rules load fine once their validity windows stop overlapping', () => {
  const v = loadVersion(version({
    rules: [
      graduated('one', [{ upTo: null, rate: '0.01' }],
        { valid: { from: null, to: '2026-03-01T00:00:00Z' } }),
      graduated('two', [{ upTo: null, rate: '0.02' }],
        { valid: { from: '2026-03-01T00:00:00Z', to: null } }),
    ],
  }));
  assert.equal(v.rules.length, 3);
  assert.equal(findConflicts(v.rules).length, 0);
});

test('the same two rules load fine once their scopes are disjoint', () => {
  const v = loadVersion(version({
    rules: [
      graduated('one', [{ upTo: null, rate: '0.01' }], { scope: { product: 'data' } }),
      graduated('two', [{ upTo: null, rate: '0.02' }], { scope: { product: 'voice' } }),
    ],
  }));
  assert.equal(findConflicts(v.rules).length, 0);
});

test('rules of different aspects never conflict, because they compose', () => {
  // An allowance and a price are both in the base layer at precedence 100, reach the same events,
  // and overlap in time -- and that is fine: one grants free units, the other prices what is left.
  const v = loadVersion(version({
    rules: [
      graduated('price', [{ upTo: null, rate: '0.01' }]),
      {
        id: 'allow', layer: 'base', kind: 'allowance', scope: { product: 'data' },
        valid: { from: null, to: null }, freeUnits: 10,
      },
    ],
  }));
  assert.equal(findConflicts(v.rules).length, 0);
});

test('two layers may not share a precedence, so precedence is a total order', () => {
  const doc = version();
  doc.layers = [{ name: 'a', precedence: 100 }, { name: 'b', precedence: 100 }];
  doc.rules = [];
  assert.throws(() => loadVersion(doc), (e) => e.code === 'E_LAYER_PRECEDENCE_DUPLICATE');
});

test('tiers must ascend and the last one must be unbounded', () => {
  assert.throws(
    () => loadVersion(version({ rules: [graduated('g', [{ upTo: 100, rate: '0.01' }])] })),
    (e) => e.code === 'E_TIERS_UNBOUNDED_MISSING',
  );
  assert.throws(
    () => loadVersion(version({
      rules: [graduated('g', [
        { upTo: 100, rate: '0.01' }, { upTo: 50, rate: '0.02' }, { upTo: null, rate: '0.03' },
      ])],
    })),
    (e) => e.code === 'E_TIERS_NOT_ASCENDING',
  );
});

test('a rule without an id is refused, because the id travels onto every charge', () => {
  const doc = version();
  doc.rules.push({ layer: 'base', kind: 'flat', scope: {}, valid: {}, rate: '0.01' });
  assert.throws(() => loadVersion(doc), (e) => e.code === 'E_RULE_ID_MISSING');
});

test('a scope cannot constrain an attribute the engine does not know', () => {
  assert.throws(
    () => loadVersion(version({
      rules: [graduated('g', [{ upTo: null, rate: '0.01' }], { scope: { produkt: 'data' } })],
    })),
    (e) => e.code === 'E_SCOPE_ATTRIBUTE_UNKNOWN',
  );
});

test('a rejected version leaves the store untouched', () => {
  const sys = system();
  const before = sys.store.allVersions('fx').length;
  assert.throws(() => sys.store.load(version({
    v: 2,
    recordedFrom: '2026-02-01T00:00:00Z',
    rules: [
      graduated('one', [{ upTo: null, rate: '0.01' }]),
      graduated('two', [{ upTo: null, rate: '0.02' }]),
    ],
  })), (e) => e.code === 'E_RULE_CONFLICT');
  assert.equal(sys.store.allVersions('fx').length, before);
});
