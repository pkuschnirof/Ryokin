import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allocate, exactNano, nanoToMinor, rateFromDecimalString, formatMinor, assertMinor, NANO,
} from '../src/money.js';

test('rates parse from decimal strings into integer nano per unit', () => {
  assert.equal(rateFromDecimalString('0.0035'), 3_500_000);
  assert.equal(rateFromDecimalString('1'), 1_000_000_000);
  assert.equal(rateFromDecimalString('0.000000001'), 1);
  assert.equal(rateFromDecimalString('12.5'), 12_500_000_000);
});

test('a rate with more than nine decimals is refused rather than silently truncated', () => {
  assert.throws(() => rateFromDecimalString('0.0000000001'), (e) => e.code === 'E_RATE_UNPARSEABLE');
});

test('quantity times rate is exact even when it overflows a double', () => {
  // A month of bytes at a per-byte rate: the product is far past 2^53, which is exactly why the
  // multiplication happens in BigInt and only the small final amount comes back as a Number.
  const bytes = 2_000_000_000_000;
  const nano = exactNano(bytes, 6_100);
  assert.equal(nano, BigInt(bytes) * 6_100n);
  assert.ok(nano > BigInt(Number.MAX_SAFE_INTEGER), 'the product is past the safe integer range');
  assert.equal(nanoToMinor(nano), 12_200_000);
});

test('rounding to minor units is half up', () => {
  assert.equal(nanoToMinor(3_500_000_000n), 4);
  assert.equal(nanoToMinor(3_499_999_999n), 3);
  assert.equal(nanoToMinor(0n), 0);
  assert.equal(nanoToMinor(-3_500_000_000n), -4);
});

test('allocated parts sum to the rounded total, exactly', () => {
  // Three lines of a third of a cent each: the total rounds to 1, and one line has to take it.
  const third = NANO / 3n;
  const r = allocate([
    { key: 'c', nano: third },
    { key: 'a', nano: third },
    { key: 'b', nano: third },
  ]);
  assert.equal(r.totalMinor, 1);
  assert.equal(r.lines.reduce((a, l) => a + l.minor, 0), 1);
});

test('the allocation does not depend on the order the lines arrive in', () => {
  // This is the whole reason allocate() tie-breaks on the key. If it depended on traversal order,
  // re-valuing a partition that no price change touched could move a minor unit between lines and
  // emit an adjustment of one cent that corresponds to nothing.
  const lines = [
    { key: 'price:r1:t0', nano: 1_500_000_000n },
    { key: 'price:r1:t1', nano: 2_500_000_000n },
    { key: 'price:r2:t0', nano: 3_500_000_000n },
  ];
  const forward = allocate(lines);
  const backward = allocate([...lines].reverse());
  const shuffled = allocate([lines[1], lines[2], lines[0]]);

  const asMap = (r) => Object.fromEntries(r.lines.map((l) => [l.key, l.minor]));
  assert.deepEqual(asMap(forward), asMap(backward));
  assert.deepEqual(asMap(forward), asMap(shuffled));
  assert.equal(forward.totalMinor, backward.totalMinor);
});

test('every line needs a key, because the key is the tie-break', () => {
  assert.throws(() => allocate([{ key: '', nano: 1n }]), (e) => e.code === 'E_LINE_KEY_MISSING');
});

test('amounts that are not safe integers are refused', () => {
  assert.throws(() => assertMinor(1.5), (e) => e.code === 'E_MONEY_NOT_INTEGER');
  assert.throws(() => assertMinor(Number.MAX_SAFE_INTEGER + 2), (e) => e.code === 'E_MONEY_NOT_INTEGER');
});

test('formatting is for display only and never feeds arithmetic', () => {
  assert.equal(formatMinor(5490000, { decimals: 4 }), '549.0000');
  assert.equal(formatMinor(-5, { decimals: 2, currency: 'USD' }), '-0.05 USD');
  assert.equal(formatMinor(0, { decimals: 2 }), '0.00');
});
