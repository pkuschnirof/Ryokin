// Groups events into partitions, and that is all it does.
//
// It holds the whole period in memory and re-groups from scratch every time it is asked, which
// is the second reason this distribution cannot reach the volume target: a correction that
// touches two per cent of the partitions re-groups one hundred per cent of the events. The
// project replaces this with a selector that computes which partitions a price-list delta
// actually reaches, from an inverted index over rule scopes.
//
// It is also the only grouping in the system, so the compiled engine has to agree with it about
// which events belong together -- a disagreement there would move a tier boundary and show up as
// a difference in the replay.

import { partitionOf, partitionKey } from '../model/partition.js';

export class PeriodAggregator {
  constructor({ profile, metrics = null }) {
    this.profile = profile;
    this.metrics = metrics;
  }

  /** Groups events into a Map of partitionKey -> { partition, events }. */
  group(events) {
    const out = new Map();
    for (const ev of events) {
      const partition = partitionOf(ev, this.profile);
      const key = partitionKey(partition, this.profile);
      let cell = out.get(key);
      if (!cell) {
        cell = { partition, partitionKey: key, events: [] };
        out.set(key, cell);
        if (this.metrics) this.metrics.partitionSeen();
      }
      cell.events.push(ev);
    }
    return out;
  }

  /** Just the partitions a set of events touches, without grouping the events themselves. */
  partitionsTouched(events) {
    const keys = new Set();
    for (const ev of events) {
      keys.add(partitionKey(partitionOf(ev, this.profile), this.profile));
    }
    return keys;
  }
}
