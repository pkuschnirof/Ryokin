import { test } from 'node:test';
import assert from 'node:assert/strict';
import { system, version, graduated, event, totalOf, TWO_DIM_PROFILE } from './_fixture.js';

// Tiers used throughout: the first 1000 units at 0.01, everything after at 0.005.
const TIERS = [{ upTo: 1000, rate: '0.01' }, { upTo: null, rate: '0.005' }];

function lines(valuation) {
  return Object.fromEntries(valuation.lines.map((l) => [l.lineKey, l.amountMinor]));
}

test('graduated tiers price the span, and the lines sum to the rounded total', () => {
  const sys = system({ versions: [version({ rules: [graduated('g', TIERS)] })] });
  const [v] = sys.rater.value([event({ quantity: 1500 })], { asOf: '2026-02-01T00:00:00Z' });

  // 1000 at 0.01 = 10.00, then 500 at 0.005 = 2.50, so 12.50 rounds to 13.
  assert.equal(v.totalMinor, 13);
  assert.deepEqual(lines(v), { 'price:g:t0': 10, 'price:g:t1': 3 });
  assert.equal(v.lines.reduce((a, l) => a + l.amountMinor, 0), v.totalMinor);
});

test('a charge is not a function of its event: the same quantity split in two costs the same', () => {
  // This is the fact the whole hard core comes out of. Two events of 750 land in different tiers
  // than one event of 1500 would if tiers were per event -- they are not, they are cumulative over
  // the partition, so the total has to match to the cent.
  const sys = system({ versions: [version({ rules: [graduated('g', TIERS)] })] });
  const [v] = sys.rater.value([
    event({ id: 'a', eventTime: '2026-02-10T10:00:00Z', quantity: 750 }),
    event({ id: 'b', eventTime: '2026-02-10T11:00:00Z', quantity: 750 }),
  ], { asOf: '2026-02-01T00:00:00Z' });

  assert.equal(v.totalMinor, 13);
  assert.deepEqual(lines(v), { 'price:g:t0': 10, 'price:g:t1': 3 });
});

test('arrival order does not change the valuation, down to the hash', () => {
  // The canonical order is by event time, so an event that arrives late sorts where it happened.
  // A late arrival and a retroactive price change therefore reduce to the same operation.
  const mk = () => [
    event({ id: 'a', eventTime: '2026-02-10T10:00:00Z', recordedAt: '2026-02-14T00:00:00Z', quantity: 750 }),
    event({ id: 'b', eventTime: '2026-02-10T11:00:00Z', recordedAt: '2026-02-10T11:00:05Z', quantity: 750 }),
  ];
  const asOf = '2026-02-01T00:00:00Z';
  const inOrder = system({ versions: [version({ rules: [graduated('g', TIERS)] })] })
    .rater.value(mk(), { asOf });
  const reversed = system({ versions: [version({ rules: [graduated('g', TIERS)] })] })
    .rater.value(mk().reverse(), { asOf });

  assert.equal(inOrder[0].valuationHash, reversed[0].valuationHash);
  assert.deepEqual(lines(inOrder[0]), lines(reversed[0]));
});

test('free units do not consume tier capacity', () => {
  // 500 free, then 1000 chargeable. Those 1000 start the ladder at zero, so they all fall in the
  // first tier: 10.00. If the allowance had eaten tier capacity the answer would be 8, and that
  // difference is the modelling choice this test pins down.
  const sys = system({
    versions: [version({
      rules: [
        graduated('g', TIERS),
        {
          id: 'allow', layer: 'base', kind: 'allowance', scope: { product: 'data' },
          valid: { from: null, to: null }, freeUnits: 500,
        },
      ],
    })],
  });
  const [v] = sys.rater.value([event({ quantity: 1500 })], { asOf: '2026-02-01T00:00:00Z' });
  assert.equal(v.totalMinor, 10);
  assert.equal(v.allowanceGranted, 500);
  assert.equal(v.allowanceUnused, 0);
  assert.equal(lines(v)['allowance:allow'], 0);
});

test('a cap brings the partition total down with a single balancing line', () => {
  const sys = system({
    versions: [version({
      rules: [
        graduated('g', TIERS),
        {
          id: 'cap5', layer: 'base', kind: 'cap', scope: { product: 'data' },
          valid: { from: null, to: null }, maxAmountMinor: 5,
        },
      ],
    })],
  });
  const [v] = sys.rater.value([event({ quantity: 1500 })], { asOf: '2026-02-01T00:00:00Z' });
  assert.equal(v.totalMinor, 5);
  assert.equal(lines(v)['cap:cap5'], -8);
  assert.equal(v.lines.reduce((a, l) => a + l.amountMinor, 0), 5);
});

test('a commitment raises it with a shortfall line', () => {
  const sys = system({
    versions: [version({
      rules: [
        graduated('g', TIERS),
        {
          id: 'commit20', layer: 'base', kind: 'commitment', scope: { product: 'data' },
          valid: { from: null, to: null }, minAmountMinor: 20,
        },
      ],
    })],
  });
  const [v] = sys.rater.value([event({ quantity: 1500 })], { asOf: '2026-02-01T00:00:00Z' });
  assert.equal(v.totalMinor, 20);
  assert.equal(lines(v)['commitment:commit20'], 7);
});

test('a partition-level aspect may not be scoped by something that varies inside a partition', () => {
  // The profile aggregates by product, so a partition spans regions. A cap scoped by region would
  // have to be resolved against whichever event happened to be first, which would make the
  // valuation depend on arrival order. It is refused instead.
  const sys = system({
    versions: [version({
      rules: [
        graduated('g', TIERS),
        {
          id: 'cap-north', layer: 'base', kind: 'cap', scope: { region: 'north' },
          valid: { from: null, to: null }, maxAmountMinor: 5,
        },
      ],
    })],
  });
  assert.throws(
    () => sys.rater.value([event({ quantity: 10 })], { asOf: '2026-02-01T00:00:00Z' }),
    (e) => e.code === 'E_PARTITION_ASPECT_SCOPE_TOO_FINE',
  );
});

test('the same cap is fine once the profile aggregates by region too', () => {
  const sys = system({
    profile: TWO_DIM_PROFILE,
    versions: [version({
      rules: [
        graduated('g', TIERS),
        {
          id: 'cap-north', layer: 'base', kind: 'cap', scope: { region: 'north' },
          valid: { from: null, to: null }, maxAmountMinor: 5,
        },
      ],
    })],
  });
  const [v] = sys.rater.value([event({ quantity: 1500 })], { asOf: '2026-02-01T00:00:00Z' });
  assert.equal(v.totalMinor, 5);
});

test('the aggregation declared by the profile decides what shares a tier ladder', () => {
  const rules = [
    graduated('g', TIERS),
    {
      id: 'g-voice', layer: 'base', kind: 'graduated', scope: { product: 'voice' },
      valid: { from: null, to: null }, tiers: TIERS,
    },
  ];
  const events = [
    event({ id: 'd1', product: 'data', quantity: 1500 }),
    event({ id: 'v1', product: 'voice', quantity: 1500 }),
  ];
  const byProduct = system({ versions: [version({ rules })] })
    .rater.value(events, { asOf: '2026-02-01T00:00:00Z' });

  // Two products, so two partitions, so two independent ladders: 13 each.
  assert.equal(byProduct.length, 2);
  assert.deepEqual(byProduct.map((v) => v.totalMinor), [13, 13]);
  assert.equal(totalOf(byProduct), 26);
});

test('an event no rule can price is refused rather than priced at zero', () => {
  const doc = version({ rules: [graduated('g', TIERS)] });
  doc.rules = doc.rules.filter((r) => r.id !== 'floor-any');
  const sys = system({ versions: [doc] });
  assert.throws(
    () => sys.rater.value([event({ product: 'voice', quantity: 10 })], { asOf: '2026-02-01T00:00:00Z' }),
    (e) => e.code === 'E_NO_PRICE',
  );
});
