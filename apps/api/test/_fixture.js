// Shared fixtures. Not a test file -- node --test only picks up *.test.js.
//
// Every test builds its own whole system. There is no shared mutable state between tests, which
// is the only reason the failures in this suite are readable.

import { buildSystem } from '../src/engine/bootstrap.js';

export const GENERIC_PROFILE = {
  slug: 'fixture',
  name: 'Fixture',
  priceList: 'fx',
  unit: 'unit',
  aggregateBy: ['product'],
  periods: 'monthly',
};

export const TWO_DIM_PROFILE = {
  ...GENERIC_PROFILE,
  slug: 'fixture_two',
  aggregateBy: ['product', 'region'],
};

/** A minimal price-list version: a catch-all floor plus whatever rules the test needs. */
export function version({ v = 1, recordedFrom = '2026-01-01T00:00:00Z', rules = [] } = {}) {
  return {
    priceList: 'fx',
    version: v,
    recordedFrom,
    currency: 'USD',
    minorDecimals: 2,
    negativeAdjustmentPolicy: 'credit_note',
    layers: [
      { name: 'floor', precedence: 50 },
      { name: 'base', precedence: 100 },
      { name: 'campaign', precedence: 300 },
    ],
    rules: [
      {
        id: 'floor-any', layer: 'floor', kind: 'flat', scope: {},
        valid: { from: null, to: null }, rate: '0',
      },
      ...rules,
    ],
  };
}

/** Builds a system with the fixture profile and the given versions loaded in order. */
export function system({ profile = GENERIC_PROFILE, versions = [version()] } = {}) {
  const sys = buildSystem({ profile, loadDefinitions: false });
  for (const doc of versions) sys.store.load(doc);
  return sys;
}

let n = 0;

/** An event with sane defaults; only say what the test is about. */
export function event(over = {}) {
  n += 1;
  return {
    id: over.id ?? `e${String(n).padStart(4, '0')}`,
    subscriber: 'sub-1',
    eventTime: '2026-02-10T12:00:00Z',
    recordedAt: '2026-02-10T12:00:05Z',
    product: 'data',
    eventType: 'session',
    region: 'north',
    segment: 'retail',
    direction: 'out',
    quantity: 100,
    unit: 'unit',
    ...over,
  };
}

/** Tier rule helper: graduated at the given bounds and rates. */
export function graduated(id, tiers, over = {}) {
  return {
    id, layer: 'base', kind: 'graduated', scope: { product: 'data' },
    valid: { from: null, to: null }, unit: 'unit', tiers, ...over,
  };
}

export function totalOf(valuations) {
  return valuations.reduce((a, v) => a + v.totalMinor, 0);
}
