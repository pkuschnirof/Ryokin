// The ledger: emitted charges and emitted adjustments, in memory.
//
// Durable state belongs in a database, because it is what has to survive a restart and what an
// auditor will want to read. This distribution keeps it in memory so the engine can be run and
// tested without one; the shape is the shape the durable version has.
//
// The one rule it enforces is the one that matters: a charge, once emitted, is immutable. There is
// no update and no delete. Changing what was charged happens by emitting an adjustment, and that
// is the hard core.

import { RyokinError } from '../errors.js';
import { checkSumInvariant } from '../model/charges.js';

export class Ledger {
  constructor() {
    this.charges = [];
    this.adjustments = [];
    this.byPartition = new Map();
    this.adjustmentKeys = new Set();
  }

  emitCharge(charge) {
    const cell = this.byPartition.get(charge.partitionKey) ?? { charges: [], adjustments: [] };
    const clash = cell.charges.find((c) => c.lineKey === charge.lineKey);
    if (clash) {
      throw new RyokinError('E_CHARGE_IMMUTABLE',
        'A charge already exists for that line of that partition',
        `partition ${charge.partitionKey}, line ${charge.lineKey}, emitted at ${clash.emittedAt}`,
        'Charges are never edited. Emit an adjustment for the difference instead.');
    }
    cell.charges.push(charge);
    this.byPartition.set(charge.partitionKey, cell);
    this.charges.push(charge);
    return charge;
  }

  /**
   * Emits an adjustment unless one bridging the same two valuations of the same partition is
   * already there. The duplicate is recognised by the adjustment's own identity, with no lock and
   * no transaction log -- which is the shape exactly-once has to take in the project, so the
   * ledger offers it from the start even though nothing emits adjustments here yet.
   */
  emitAdjustment(adjustment) {
    if (this.adjustmentKeys.has(adjustment.idempotencyKey)) {
      return { emitted: false, adjustment: null, reason: 'already_emitted' };
    }
    const cell = this.byPartition.get(adjustment.partitionKey) ?? { charges: [], adjustments: [] };
    cell.adjustments.push(adjustment);
    this.byPartition.set(adjustment.partitionKey, cell);
    this.adjustments.push(adjustment);
    this.adjustmentKeys.add(adjustment.idempotencyKey);
    return { emitted: true, adjustment, reason: null };
  }

  chargesFor(partitionKey) {
    return this.byPartition.get(partitionKey)?.charges ?? [];
  }

  adjustmentsFor(partitionKey) {
    return this.byPartition.get(partitionKey)?.adjustments ?? [];
  }

  partitionKeys() {
    return [...this.byPartition.keys()].sort();
  }

  emittedTotal(partitionKey) {
    const c = this.chargesFor(partitionKey).reduce((a, x) => a + x.amountMinor, 0);
    const a = this.adjustmentsFor(partitionKey).reduce((s, x) => s + x.amountMinor, 0);
    return c + a;
  }

  /** The sum invariant for one partition, against a valuation total. */
  checkPartition(partitionKey, valuationMinor) {
    return checkSumInvariant({
      charges: this.chargesFor(partitionKey),
      adjustments: this.adjustmentsFor(partitionKey),
      valuationMinor,
    });
  }

  /**
   * The sum invariant for every partition that has emitted money, against a map of current
   * valuations. Returns the partitions that drift, not a boolean: when this fails the useful
   * thing is which ones and by how much.
   */
  checkAll(valuationsByKey) {
    const bad = [];
    for (const key of this.partitionKeys()) {
      const v = valuationsByKey.get(key);
      if (v === undefined) {
        bad.push({ partitionKey: key, drift: this.emittedTotal(key), reason: 'no_valuation' });
        continue;
      }
      const r = this.checkPartition(key, v);
      if (!r.ok) bad.push({ partitionKey: key, ...r, reason: 'drift' });
    }
    return { ok: bad.length === 0, checked: this.byPartition.size, failures: bad };
  }
}

/**
 * The event log. Append-only, because an event is a statement about something that happened and
 * re-receiving it must not change the valuation.
 *
 * Re-ingesting the same event id is a no-op rather than an error: upstream mediation retries, and
 * a retry that corrupted a period would be worse than a retry that is ignored.
 */
export class EventLog {
  constructor() {
    this.events = [];
    this.ids = new Set();
  }

  append(event) {
    if (this.ids.has(event.id)) return { appended: false, reason: 'duplicate_id' };
    this.ids.add(event.id);
    this.events.push(event);
    return { appended: true, reason: null };
  }

  all() {
    return this.events;
  }

  get size() {
    return this.events.length;
  }

  forSubscriber(subscriber) {
    return this.events.filter((e) => e.subscriber === subscriber);
  }
}
