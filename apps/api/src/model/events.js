// A usage event. Two instants, and they are not interchangeable.
//
//   eventTime  -- when the consumption happened. This decides which period it belongs to, which
//                 validity window reaches it, and where it sits in the canonical order.
//   recordedAt -- when we received it. This decides nothing about the price. It exists so that a
//                 late arrival is visible as such, and so the engine can tell the difference
//                 between "this event is new" and "this event happened recently".
//
// An event that arrives three days after it happened is not a new event at the current price. It
// belongs in the middle of a period that may already be rated, and inserting it there can move
// everything after it into a different tier. That is why the two instants are separate fields and
// why nothing on the pricing path is allowed to read recordedAt.

import { RyokinError } from '../errors.js';
import { assertInstant } from '../time.js';
import { SCOPE_ATTRIBUTES } from '../scope.js';

export const EVENT_ATTRIBUTES = SCOPE_ATTRIBUTES;

export function normalizeEvent(raw) {
  if (typeof raw?.id !== 'string' || raw.id === '') {
    throw new RyokinError('E_EVENT_ID_MISSING', 'Event has no id',
      JSON.stringify(raw)?.slice(0, 120),
      'Event ids break the tie when two events share an instant, so they are required and must '
      + 'be stable across re-ingestion.');
  }
  if (typeof raw.subscriber !== 'string' || raw.subscriber === '') {
    throw new RyokinError('E_EVENT_SUBSCRIBER_MISSING', 'Event names no subscriber',
      `event ${raw.id}`, 'Every event belongs to a subscriber; the partition key starts there.');
  }
  assertInstant(raw.eventTime, `event ${raw.id} eventTime`);
  assertInstant(raw.recordedAt, `event ${raw.id} recordedAt`);
  if (!Number.isSafeInteger(raw.quantity) || raw.quantity < 0) {
    throw new RyokinError('E_EVENT_QUANTITY_INVALID', 'Event quantity is not a non-negative integer',
      `event ${raw.id} quantity = ${String(raw.quantity)}`,
      'Quantities are integers in the unit the profile declares. Fractional usage is expressed by '
      + 'choosing a smaller unit, never by a float.');
  }

  const ev = {
    id: raw.id,
    subscriber: raw.subscriber,
    eventTime: raw.eventTime,
    recordedAt: raw.recordedAt,
    quantity: raw.quantity,
    unit: raw.unit ?? null,
  };
  for (const a of EVENT_ATTRIBUTES) {
    if (a === 'subscriber') continue;
    if (raw[a] !== undefined) {
      if (typeof raw[a] !== 'string' || raw[a] === '') {
        throw new RyokinError('E_EVENT_ATTRIBUTE_INVALID', 'Event attribute is not a non-empty string',
          `event ${raw.id} ${a} = ${JSON.stringify(raw[a])}`,
          'Attributes are exact strings; a missing attribute is left out rather than set to null.');
      }
      ev[a] = raw[a];
    }
  }
  return ev;
}

/** True when an event reached us later than the period it belongs to would suggest. */
export function arrivedLate(event, { graceSeconds = 0 } = {}) {
  const t = Date.parse(event.eventTime);
  const r = Date.parse(event.recordedAt);
  return r - t > graceSeconds * 1000;
}
