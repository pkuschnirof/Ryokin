import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { system, version, graduated, event } from './_fixture.js';

const TIERS_OLD = [{ upTo: 1000, rate: '0.01' }, { upTo: null, rate: '0.005' }];
const TIERS_NEW = [{ upTo: 1000, rate: '0.01' }, { upTo: null, rate: '0.004' }];

test('the version in force is the latest one recorded at or before asOf', () => {
  const sys = system({
    versions: [
      version({ v: 1, recordedFrom: '2026-01-01T00:00:00Z' }),
      version({ v: 2, recordedFrom: '2026-04-15T00:00:00Z' }),
      version({ v: 3, recordedFrom: '2026-05-01T00:00:00Z' }),
    ],
  });
  const at = (s) => sys.store.versionAsOf('fx', s).version;
  assert.equal(at('2026-01-01T00:00:00Z'), 1);
  assert.equal(at('2026-04-14T23:59:59Z'), 1);
  assert.equal(at('2026-04-15T00:00:00Z'), 2);
  assert.equal(at('2026-04-30T00:00:00Z'), 2);
  assert.equal(at('2026-12-31T00:00:00Z'), 3);
});

test('asking about an instant before anything was known is an error, not an empty price list', () => {
  const sys = system({ versions: [version({ v: 1, recordedFrom: '2026-01-01T00:00:00Z' })] });
  assert.throws(
    () => sys.store.versionAsOf('fx', '2025-12-31T00:00:00Z'),
    (e) => e.code === 'E_PRICELIST_NOT_YET_KNOWN',
  );
});

test('recorded time only moves forward: a version cannot be slipped in behind one already there', () => {
  // Rewriting when we learned something would destroy the ability to re-value the past under the
  // view we actually held, which is the one thing the recorded axis exists for.
  const sys = system({ versions: [version({ v: 1, recordedFrom: '2026-04-01T00:00:00Z' })] });
  assert.throws(
    () => sys.store.load(version({ v: 2, recordedFrom: '2026-02-01T00:00:00Z' })),
    (e) => e.code === 'E_VERSION_OUT_OF_ORDER',
  );
});

test('a version number is never reused', () => {
  const sys = system({ versions: [version({ v: 1, recordedFrom: '2026-01-01T00:00:00Z' })] });
  assert.throws(
    () => sys.store.load(version({ v: 1, recordedFrom: '2026-06-01T00:00:00Z' })),
    (e) => e.code === 'E_VERSION_EXISTS',
  );
});

test('the two axes are independent: the same event is worth different amounts at two asOf', () => {
  // The event is fixed in February. What changes is what we know. A correction recorded in April
  // with validity back to January makes that February event worth less -- and the February
  // valuation is still reachable, which is the whole point of keeping the axes apart.
  const sys = system({
    versions: [
      version({ v: 1, recordedFrom: '2026-01-01T00:00:00Z', rules: [graduated('g', TIERS_OLD)] }),
      version({
        v: 2,
        recordedFrom: '2026-04-15T00:00:00Z',
        rules: [graduated('g2', TIERS_NEW, { valid: { from: '2026-01-01T00:00:00Z', to: null } })],
      }),
    ],
  });
  const ev = [event({ eventTime: '2026-02-10T12:00:00Z', quantity: 1500 })];

  const asKnownInFebruary = sys.rater.value(ev, { asOf: '2026-02-20T00:00:00Z' })[0];
  const asKnownInMay = sys.rater.value(ev, { asOf: '2026-05-01T00:00:00Z' })[0];

  // 1000 at 0.01 plus 500 at 0.005 = 12.50 -> 13; the correction drops the tail to 0.004 -> 12.
  assert.equal(asKnownInFebruary.totalMinor, 13);
  assert.equal(asKnownInMay.totalMinor, 12);
  assert.notEqual(asKnownInFebruary.valuationHash, asKnownInMay.valuationHash);
});

test('valuation is a pure function of events, price list and asOf', () => {
  // Called twice with the same three inputs it gives the same answer, including the hash. Without
  // that the differential replay of the programme would be comparing two databases instead of two
  // engines.
  const mk = () => system({
    versions: [version({ rules: [graduated('g', TIERS_OLD)] })],
  });
  const ev = [event({ id: 'fixed', quantity: 1500 })];
  const a = mk().rater.value(ev, { asOf: '2026-02-01T00:00:00Z' })[0];
  const b = mk().rater.value(ev, { asOf: '2026-02-01T00:00:00Z' })[0];
  assert.equal(a.valuationHash, b.valuationHash);
  assert.equal(a.totalMinor, b.totalMinor);
});

test('rating without an asOf is refused rather than defaulted to now', () => {
  const sys = system({ versions: [version({ rules: [graduated('g', TIERS_OLD)] })] });
  assert.throws(() => sys.rater.value([event()], {}), (e) => e.code === 'E_ASOF_REQUIRED');
});

test('the retroactive correction shipped in the repository is visible from the first run', () => {
  // definitions/pricelists/generic-retail/v2.json corrects the second data tier with validity back
  // to January and recorded time in April. 20 GB consumed in February is worth 62.00 as the list
  // was known then and 52.50 as it is known now, so that partition owes 9.50 back -- a negative
  // adjustment, which by declared policy goes out as a credit note.
  const sys = buildSystem({ profileSlug: 'generic' });
  const ev = [event({
    id: 'shipped', product: 'data', region: 'south',
    eventTime: '2026-02-10T12:00:00Z', quantity: 20_000_000_000,
  })];

  const before = sys.rater.value(ev, { asOf: '2026-02-20T00:00:00Z' })[0];
  const after = sys.rater.value(ev, { asOf: '2026-04-20T00:00:00Z' })[0];

  assert.equal(before.priceListVersion, 1);
  assert.equal(after.priceListVersion, 2);
  assert.equal(before.totalMinor, 6200);
  assert.equal(after.totalMinor, 5250);
  assert.equal(after.totalMinor - before.totalMinor, -950);

  const policy = sys.store.versionAsOf('generic-retail', '2026-04-20T00:00:00Z')
    .negativeAdjustmentPolicy;
  assert.equal(policy, 'credit_note');
});

test('a campaign layer wins over base for the events it reaches, and only those', () => {
  // v3 adds a northern data campaign valid May to July. Southern consumption in the same period is
  // untouched: layering is per event, and precedence is what decides.
  const sys = buildSystem({ profileSlug: 'generic' });
  const asOf = '2026-05-02T00:00:00Z';
  const north = sys.rater.value([event({
    id: 'n', product: 'data', region: 'north',
    eventTime: '2026-05-10T12:00:00Z', quantity: 20_000_000_000,
  })], { asOf })[0];
  const south = sys.rater.value([event({
    id: 's', product: 'data', region: 'south',
    eventTime: '2026-05-10T12:00:00Z', quantity: 20_000_000_000,
  })], { asOf })[0];

  assert.ok(north.lines.some((l) => l.ruleId === 'campaign-north-data'));
  assert.ok(south.lines.every((l) => l.ruleId !== 'campaign-north-data'));
  assert.ok(north.totalMinor < south.totalMinor);
});
