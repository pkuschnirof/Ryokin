import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger, EventLog } from '../src/store/memoryStore.js';
import { makeCharge, makeAdjustment, checkSumInvariant } from '../src/model/charges.js';
import { system, version, graduated, event } from './_fixture.js';

const TIERS = [{ upTo: 1000, rate: '0.01' }, { upTo: null, rate: '0.005' }];

function charge(over = {}) {
  return makeCharge({
    partitionKey: 'sub-1|2026-02|product=data',
    lineKey: 'price:g:t0',
    kind: 'graduated',
    ruleId: 'g',
    priceList: 'fx',
    priceListVersion: 1,
    quantity: 1000,
    amountMinor: 1000,
    emittedAt: '2026-03-01T00:00:00Z',
    valuationHash: 'aaaaaaaaaaaaaaaa',
    ...over,
  });
}

test('a charge cannot be emitted twice for the same line of the same partition', () => {
  const l = new Ledger();
  l.emitCharge(charge());
  assert.throws(() => l.emitCharge(charge({ amountMinor: 999 })),
    (e) => e.code === 'E_CHARGE_IMMUTABLE');
});

test('there is no way to edit or delete a charge', () => {
  const l = new Ledger();
  const c = l.emitCharge(charge());
  assert.ok(Object.isFrozen(c));
  assert.equal(typeof l.updateCharge, 'undefined');
  assert.equal(typeof l.deleteCharge, 'undefined');
});

test('an adjustment is identified by the pair of valuations it bridges', () => {
  // This is how exactly-once is meant to work in the project: no lock, no transaction log. Two
  // adjustments that bridge the same two valuations of the same partition ARE the same adjustment.
  const a = makeAdjustment({
    partitionKey: 'p1', amountMinor: -500, reason: 'price_correction', policy: 'credit_note',
    fromValuationHash: 'aaaa', toValuationHash: 'bbbb',
    priceListVersionFrom: 1, priceListVersionTo: 2, emittedAt: '2026-04-20T00:00:00Z',
  });
  assert.equal(a.idempotencyKey, 'p1::aaaa->bbbb');
});

test('re-emitting the same adjustment emits nothing the second time', () => {
  const l = new Ledger();
  const mk = () => makeAdjustment({
    partitionKey: 'p1', amountMinor: -500, reason: 'price_correction', policy: 'credit_note',
    fromValuationHash: 'aaaa', toValuationHash: 'bbbb',
    priceListVersionFrom: 1, priceListVersionTo: 2, emittedAt: '2026-04-20T00:00:00Z',
  });
  const first = l.emitAdjustment(mk());
  const second = l.emitAdjustment(mk());
  assert.equal(first.emitted, true);
  assert.equal(second.emitted, false);
  assert.equal(second.reason, 'already_emitted');
  assert.equal(l.adjustments.length, 1);
});

test('a negative adjustment without a declared policy is refused', () => {
  // Which of the three it should be depends on the vertical, not on the arithmetic, so the engine
  // does not pick. For this instance the decision is on record: credit note.
  assert.throws(() => makeAdjustment({
    partitionKey: 'p1', amountMinor: -500, reason: 'price_correction', policy: undefined,
    fromValuationHash: 'a', toValuationHash: 'b',
    priceListVersionFrom: 1, priceListVersionTo: 2, emittedAt: '2026-04-20T00:00:00Z',
  }), (e) => e.code === 'E_NEGATIVE_ADJUSTMENT_POLICY_MISSING');
});

test('the sum invariant reports the drift, not just a boolean', () => {
  const r = checkSumInvariant({
    charges: [{ amountMinor: 8000 }],
    adjustments: [{ amountMinor: -500 }],
    valuationMinor: 7500,
  });
  assert.equal(r.ok, true);
  assert.equal(r.drift, 0);

  const bad = checkSumInvariant({
    charges: [{ amountMinor: 8000 }],
    adjustments: [],
    valuationMinor: 7500,
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.drift, 500);
});

test('the invariant holds right after rating and breaks the moment the view moves', () => {
  // Rate under version 1, then re-value under version 2. The emitted money has not changed, so the
  // invariant now fails by exactly what is owed. That failure IS the work order for the hard core.
  const sys = system({
    versions: [
      version({ v: 1, recordedFrom: '2026-01-01T00:00:00Z', rules: [graduated('g', TIERS)] }),
      version({
        v: 2,
        recordedFrom: '2026-04-15T00:00:00Z',
        rules: [graduated('g2', [{ upTo: 1000, rate: '0.01' }, { upTo: null, rate: '0.004' }],
          { valid: { from: '2026-01-01T00:00:00Z', to: null } })],
      }),
    ],
  });
  const ev = [event({ quantity: 1500 })];

  sys.rater.rate(ev, {
    asOf: '2026-02-01T00:00:00Z', emittedAt: '2026-03-01T00:00:00Z', ledger: sys.ledger,
  });

  const asFebruary = new Map(sys.rater.value(ev, { asOf: '2026-02-01T00:00:00Z' })
    .map((v) => [v.partitionKey, v.totalMinor]));
  assert.equal(sys.ledger.checkAll(asFebruary).ok, true);

  const asMay = new Map(sys.rater.value(ev, { asOf: '2026-05-01T00:00:00Z' })
    .map((v) => [v.partitionKey, v.totalMinor]));
  const after = sys.ledger.checkAll(asMay);
  assert.equal(after.ok, false);
  assert.equal(after.failures.length, 1);
  assert.equal(after.failures[0].drift, 1); // 13 charged, 12 owed
});

test('the event log ignores a re-ingested id instead of corrupting the period', () => {
  const log = new EventLog();
  const e = event({ id: 'same' });
  assert.equal(log.append(e).appended, true);
  assert.equal(log.append(e).appended, false);
  assert.equal(log.size, 1);
});
