// The partition is the unit of valuation, and the reason it exists is the single most important
// fact about this engine:
//
//   A CHARGE IS NOT A FUNCTION OF ITS EVENT.
//
// If the first 100 GB are priced one way and the next 900 another, the charge for event number
// four thousand depends on every event that came before it in the period. The same is true of a
// free allowance, of a monthly cap and of a minimum commitment. The charge depends on where the
// event sits in a running aggregate.
//
// Two consequences follow, and the whole hard core of the project comes out of them:
//
//   You cannot re-value one event. Correcting a rate that touches event number three can move
//   event number four thousand into a different tier, so the unit of re-valuation is the whole
//   partition.
//
//   You cannot re-value everything either. There are twelve million partitions in the volume
//   target, so a correction has to be narrowed to the partitions it actually reaches -- and a
//   rule's reach is a predicate over attributes, not a key.
//
// A partition is a subscriber, a period, and the values of the attributes the profile aggregates
// by. Everything inside it shares one running aggregate.

import { RyokinError } from '../errors.js';
import { monthlyPeriod } from '../time.js';

/** Builds the partition an event belongs to, under a profile's aggregation rule. */
export function partitionOf(event, profile) {
  const periodId = monthlyPeriod(event.eventTime);
  const dims = {};
  for (const a of profile.aggregateBy) {
    const v = event[a];
    if (v === undefined) {
      throw new RyokinError('E_PARTITION_DIMENSION_MISSING',
        'Event lacks an attribute the profile aggregates by',
        `event ${event.id} has no ${a}, and profile ${profile.slug} aggregates by `
        + `[${profile.aggregateBy.join(', ')}]`,
        'Either the ingestion is dropping the attribute or the profile aggregates by something '
        + 'this event stream does not carry.');
    }
    dims[a] = v;
  }
  return { subscriber: event.subscriber, periodId, dims };
}

/** A stable string key. Attribute order comes from the profile, so it is fixed per instance. */
export function partitionKey(partition, profile) {
  const tail = profile.aggregateBy.map((a) => `${a}=${partition.dims[a]}`).join('&');
  return `${partition.subscriber}|${partition.periodId}|${tail || '*'}`;
}

export function parsePartitionKey(key) {
  const [subscriber, periodId, tail] = key.split('|');
  if (!subscriber || !periodId) {
    throw new RyokinError('E_PARTITION_KEY_INVALID', 'Partition key is not subscriber|period|dims',
      `key = ${JSON.stringify(key)}`, 'Use the key the engine emitted.');
  }
  const dims = {};
  if (tail && tail !== '*') {
    for (const pair of tail.split('&')) {
      const i = pair.indexOf('=');
      dims[pair.slice(0, i)] = pair.slice(i + 1);
    }
  }
  return { subscriber, periodId, dims };
}
