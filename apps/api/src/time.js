// Time, and there are two axes of it.
//
//   VALIDITY TIME (business time) says which consumption a rule applies to: "this rate governs
//   consumption from January to March".
//
//   RECORDED TIME (transaction time) says since when we knew it: "this correction was loaded on
//   April 15th".
//
// A charge for an event on February 3rd, rated on February 4th, used the price list as it was
// known that day. When a correction lands on April 15th with validity back to January, that
// event has to be re-valuable under the NEW view of February without losing the record of what
// was charged under the old one. Keeping the two axes apart is what makes that possible, and
// collapsing them into one "effective date" is the mistake this module exists to prevent.
//
// Instants are ISO 8601 strings in UTC. They compare correctly as strings, which is the only
// reason this engine can keep them as strings on the hot path. Intervals are half-open:
// [from, to), with `null` meaning unbounded on that side.

import { RyokinError } from './errors.js';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export function assertInstant(s, what = 'instant') {
  if (typeof s !== 'string' || !ISO.test(s)) {
    throw new RyokinError(
      'E_INSTANT_INVALID',
      'Instant is not an ISO 8601 UTC string',
      `${what} = ${JSON.stringify(s)}`,
      'Write instants as 2026-02-03T00:00:00Z. Local times and offsets are rejected on purpose.',
    );
  }
  return s;
}

/** Builds a half-open interval [from, to). Either side may be null for unbounded. */
export function interval(from, to) {
  if (from !== null && from !== undefined) assertInstant(from, 'interval.from');
  if (to !== null && to !== undefined) assertInstant(to, 'interval.to');
  const f = from ?? null;
  const t = to ?? null;
  if (f !== null && t !== null && t <= f) {
    throw new RyokinError(
      'E_INTERVAL_EMPTY',
      'Interval ends at or before it starts',
      `[${f}, ${t})`,
      'Intervals are half-open and must contain at least one instant.',
    );
  }
  return { from: f, to: t };
}

/** True when `at` falls inside [iv.from, iv.to). */
export function contains(iv, at) {
  if (iv.from !== null && at < iv.from) return false;
  if (iv.to !== null && at >= iv.to) return false;
  return true;
}

/** True when two half-open intervals share at least one instant. */
export function overlaps(a, b) {
  const aEndsBeforeB = a.to !== null && b.from !== null && a.to <= b.from;
  const bEndsBeforeA = b.to !== null && a.from !== null && b.to <= a.from;
  return !aEndsBeforeB && !bEndsBeforeA;
}

/**
 * The canonical order of events inside a partition.
 *
 * The order is by EVENT time, never by arrival time: an event that shows up three days late
 * belongs where it happened, not where it landed. That is the whole reason a late event and a
 * retroactive price correction are the same problem -- both are an insertion into the middle of
 * an ordered aggregate.
 *
 * The tie-break on event id is not cosmetic. Two events can carry the same instant, and tiered
 * allocation depends on which one is counted first, so without a total order the valuation of a
 * partition would not be reproducible and the differential replay would prove nothing.
 */
export function compareCanonical(a, b) {
  if (a.eventTime !== b.eventTime) return a.eventTime < b.eventTime ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/** Sorts a copy of the events into canonical order. */
export function canonicalOrder(events) {
  return [...events].sort(compareCanonical);
}

/** The monthly period an instant belongs to, as "YYYY-MM". Periods come from the profile. */
export function monthlyPeriod(at) {
  assertInstant(at, 'period instant');
  return at.slice(0, 7);
}

/** The half-open interval covered by a "YYYY-MM" period. */
export function periodInterval(periodId) {
  if (!/^\d{4}-\d{2}$/.test(periodId)) {
    throw new RyokinError('E_PERIOD_INVALID', 'Period id is not YYYY-MM',
      `periodId = ${JSON.stringify(periodId)}`, 'Monthly periods are written 2026-02.');
  }
  const y = Number(periodId.slice(0, 4));
  const m = Number(periodId.slice(5, 7));
  const from = `${periodId}-01T00:00:00Z`;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const to = `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-01T00:00:00Z`;
  return interval(from, to);
}
