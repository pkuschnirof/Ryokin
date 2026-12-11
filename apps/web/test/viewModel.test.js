import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatMinor, describePartition, rulesByAspect, windowLabel, isRetroactive,
  summariseInvariant, describeError,
} from '../src/viewModel.js';

test('amounts format from integer minor units at any scale', () => {
  assert.equal(formatMinor(6200, { decimals: 2, currency: 'USD' }), '62.00 USD');
  assert.equal(formatMinor(-950, { decimals: 2 }), '-9.50');
  assert.equal(formatMinor(2500000, { decimals: 4 }), '250.0000');
  assert.equal(formatMinor(7, { decimals: 2 }), '0.07');
  assert.equal(formatMinor(0, { decimals: 2 }), '0.00');
});

test('a non-integer amount renders as unknown rather than as a rounded guess', () => {
  // The console never invents a value it was not given. A float arriving here means something
  // upstream is wrong, and showing "12.34" would hide it.
  assert.equal(formatMinor(1.5), '--');
  assert.equal(formatMinor(undefined), '--');
  assert.equal(formatMinor(null), '--');
});

test('a partition key reads back into its parts', () => {
  assert.deepEqual(describePartition('sub-0001|2026-02|product=data&region=north'), {
    subscriber: 'sub-0001',
    periodId: '2026-02',
    dims: { product: 'data', region: 'north' },
  });
  assert.deepEqual(describePartition('sub-1|2026-02|*').dims, {});
});

test('rules group by aspect, highest precedence first, id breaking the tie', () => {
  const grouped = rulesByAspect([
    { id: 'b', aspect: 'price', precedence: 100 },
    { id: 'a', aspect: 'price', precedence: 100 },
    { id: 'c', aspect: 'price', precedence: 300 },
    { id: 'cap', aspect: 'cap', precedence: 100 },
  ]);
  assert.deepEqual(grouped.price.map((r) => r.id), ['c', 'a', 'b']);
  assert.deepEqual(grouped.cap.map((r) => r.id), ['cap']);
  assert.deepEqual(grouped.commitment, []);
});

test('an unbounded validity window reads as a dash, not as null', () => {
  assert.equal(windowLabel({ from: null, to: null }), '-- to --');
  assert.equal(windowLabel({ from: '2026-01-01T00:00:00Z', to: null }), '2026-01-01 to --');
});

test('a rule is retroactive when its validity starts before the version was recorded', () => {
  // This is the one thing the console has to make obvious, because it is the difference between a
  // change that costs nothing and a change that owes money on periods already invoiced.
  assert.equal(isRetroactive(
    { valid: { from: '2026-01-01T00:00:00Z' } }, '2026-04-15T00:00:00Z',
  ), true);
  assert.equal(isRetroactive(
    { valid: { from: '2026-05-01T00:00:00Z' } }, '2026-05-01T00:00:00Z',
  ), false);
  assert.equal(isRetroactive({ valid: { from: null } }, '2026-04-15T00:00:00Z'), false);
});

test('the invariant summary keeps money owed back and money under-charged apart', () => {
  // Netting them would hide both. A partition owing 10 and another short by 10 is not a system in
  // balance, it is two errors.
  const s = summariseInvariant({
    ok: false,
    checked: 5,
    failures: [{ drift: 950 }, { drift: 300 }, { drift: -120 }],
  });
  assert.equal(s.ok, false);
  assert.equal(s.checked, 5);
  assert.equal(s.failing, 3);
  assert.equal(s.owedBackCount, 2);
  assert.equal(s.owedBackMinor, 1250);
  assert.equal(s.underChargedCount, 1);
  assert.equal(s.underChargedMinor, -120);
});

test('a clean invariant summarises as clean', () => {
  const s = summariseInvariant({ ok: true, checked: 12, failures: [] });
  assert.equal(s.ok, true);
  assert.equal(s.failing, 0);
  assert.equal(s.owedBackMinor, 0);
});

test('an error payload keeps the four fields and invents nothing', () => {
  assert.deepEqual(describeError({
    error: { code: 'E_REVALUATION_NOT_IMPLEMENTED', what: 'w', why: 'y', fix: 'f' },
  }), { code: 'E_REVALUATION_NOT_IMPLEMENTED', what: 'w', why: 'y', fix: 'f' });
  assert.equal(describeError({}), null);
  assert.deepEqual(describeError({ error: {} }), { code: 'E_UNKNOWN', what: '', why: '', fix: '' });
});
