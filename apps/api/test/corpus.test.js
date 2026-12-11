import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rng, generatePeriod, generateWindow } from '../src/corpus/generator.js';
import { normalizeEvent, arrivedLate } from '../src/model/events.js';
import { canonicalOrder } from '../src/time.js';

const hash = (xs) => createHash('sha256').update(JSON.stringify(xs)).digest('hex');

test('the same seed produces the same stream, which is what makes the corpus a commit', () => {
  const a = Array.from({ length: 50 }, rng(42));
  const b = Array.from({ length: 50 }, rng(42));
  const c = Array.from({ length: 50 }, rng(43));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('the same seed produces the same events, byte for byte', () => {
  const opts = { periodId: '2026-02', subscribers: 40, eventsPerSub: 6, seed: 20260101 };
  assert.equal(hash(generatePeriod(opts)), hash(generatePeriod(opts)));
});

test('every generated event passes the ingestion contract', () => {
  const events = generatePeriod({ periodId: '2026-02', subscribers: 30, eventsPerSub: 5, seed: 7 });
  assert.ok(events.length > 0);
  for (const e of events) assert.doesNotThrow(() => normalizeEvent(e));
});

test('events are emitted in arrival order, not event order', () => {
  // On purpose. Anything downstream that assumes they come sorted by event time is a bug this
  // corpus is meant to expose, and a corpus that hands them over pre-sorted would hide it.
  const events = generatePeriod({ periodId: '2026-02', subscribers: 30, eventsPerSub: 6, seed: 11 });
  const byArrival = events.map((e) => e.id);
  const byEvent = canonicalOrder(events).map((e) => e.id);
  assert.notDeepEqual(byArrival, byEvent, 'the two orders have to differ or the case is untested');
});

test('the corpus contains events that arrived days after they happened', () => {
  // The ugly case the whole of task 8 is about: an insertion into the middle of a period that may
  // already have been valued.
  const events = generatePeriod({
    periodId: '2026-02', subscribers: 200, eventsPerSub: 8, seed: 3, lateFraction: 0.05,
  });
  const late = events.filter((e) => arrivedLate(e, { graceSeconds: 86_400 }));
  assert.ok(late.length > 0, 'no late arrivals generated');
  const days = late.map((e) => (Date.parse(e.recordedAt) - Date.parse(e.eventTime)) / 86_400_000);
  assert.ok(Math.max(...days) >= 1);
});

test('every event falls inside the period it was generated for', () => {
  const events = generatePeriod({ periodId: '2026-02', subscribers: 50, eventsPerSub: 4, seed: 5 });
  for (const e of events) {
    assert.ok(e.eventTime >= '2026-02-01T00:00:00Z');
    assert.ok(e.eventTime < '2026-03-01T00:00:00Z');
  }
});

test('a window spans consecutive months and rolls the year over', () => {
  const events = generateWindow({
    fromPeriod: '2026-11', periods: 3, subscribers: 5, eventsPerSub: 2, seed: 9,
  });
  const months = [...new Set(events.map((e) => e.eventTime.slice(0, 7)))].sort();
  assert.deepEqual(months, ['2026-11', '2026-12', '2027-01']);
});

test('some subscribers change product mid-period', () => {
  const events = generatePeriod({ periodId: '2026-02', subscribers: 300, eventsPerSub: 8, seed: 17 });
  const bySub = new Map();
  for (const e of events) {
    if (!bySub.has(e.subscriber)) bySub.set(e.subscriber, new Set());
    bySub.get(e.subscriber).add(e.product);
  }
  const switched = [...bySub.values()].filter((s) => s.size > 1);
  assert.ok(switched.length > 0, 'nobody switched product, so that case is untested');
});
