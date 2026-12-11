// The naive rater: the whole of this distribution's rating path, and deliberately the slowest
// thing that could possibly be correct.
//
// Per event it asks the store to resolve a rule, and the store answers by walking every rule in
// the version in force. With fifty thousand rules in the catalogue that is fifty thousand
// comparisons per event per aspect, so the cost per event IS the cost of the catalogue. Loading a
// bigger price list makes rating slower even for a subscriber none of the new rules can reach.
// That is the ceiling the project exists to break.
//
// Being slow is not the point, though. The point is that it is simple enough to believe, and that
// makes it the ORACLE: whatever the compiled engine produces has to equal what this produces, to
// the cent, over the whole corpus. A faster engine with no oracle is a faster engine nobody can
// check.

import { RyokinError } from '../errors.js';
import { makeCharge } from '../model/charges.js';
import { valuePartition } from './allocator.js';
import { incompatibleWithProfile } from '../model/pricelist.js';
import { PeriodAggregator } from './periodAggregator.js';

export class NaiveRater {
  constructor({ store, profile, metrics = null }) {
    this.store = store;
    this.profile = profile;
    this.metrics = metrics;
    this.aggregator = new PeriodAggregator({ profile, metrics });
  }

  /**
   * Values every partition the given events touch, under the price list as known at `asOf`.
   * Values only -- nothing is emitted, nothing is stored. Valuation is a pure function of
   * (events, price list, asOf), and keeping it that way is what lets the replay compare two
   * engines instead of two databases.
   */
  value(events, { asOf, priceList = this.profile.priceList } = {}) {
    if (typeof asOf !== 'string') {
      throw new RyokinError('E_ASOF_REQUIRED', 'Valuation needs an asOf instant',
        'asOf is missing',
        'Rating is bitemporal: you have to say which view of the price list to use. Passing "now" '
        + 'implicitly is how a re-valuation silently uses a different list than the original run.');
    }
    // Once per run, not per partition: a price list whose allowance, cap or commitment rules are
    // scoped more finely than this profile's partitions cannot be applied honestly, and the naive
    // path would ignore those rules in silence rather than complain.
    this.assertCompatible(asOf, priceList);

    const groups = this.aggregator.group(events);
    const out = [];
    for (const [key, cell] of groups) {
      if (this.metrics) {
        for (let i = 0; i < cell.events.length; i += 1) this.metrics.event();
        this.metrics.partitionValued();
      }
      out.push(valuePartition({
        partition: cell.partition,
        partitionKey: key,
        events: cell.events,
        store: this.store,
        priceList,
        asOf,
        profile: this.profile,
      }));
    }
    out.sort((a, b) => (a.partitionKey < b.partitionKey ? -1 : 1));
    return out;
  }

  /** Raises if the version in force at `asOf` has partition-level rules this profile cannot fix. */
  assertCompatible(asOf, priceList = this.profile.priceList) {
    const version = this.store.versionAsOf(priceList, asOf);
    const bad = incompatibleWithProfile(version, this.profile);
    if (bad.length > 0) {
      const b = bad[0];
      throw new RyokinError(
        'E_PARTITION_ASPECT_SCOPE_TOO_FINE',
        'A price list rule is scoped more finely than the partitions of this profile',
        `rule ${b.ruleId} (${b.aspect}) is scoped by ${b.attribute}, but partitions of profile `
        + `${this.profile.slug} only fix [subscriber, ${this.profile.aggregateBy.join(', ')}]`
        + (bad.length > 1 ? ` (+${bad.length - 1} more)` : ''),
        'Either widen the rule to the partition, or make the profile aggregate by that attribute '
        + 'too. The engine will not resolve it against whichever event came first, and it will not '
        + 'quietly ignore it either.',
      );
    }
    return version;
  }

  /**
   * Values and emits. Charges are immutable once emitted, so a partition that already has charges
   * is refused: reconciling an existing valuation with a new one is exactly the hard core, and
   * pretending to do it here by overwriting would destroy the record this engine is supposed to
   * keep.
   */
  rate(events, { asOf, emittedAt, priceList = this.profile.priceList, ledger } = {}) {
    if (!ledger) {
      throw new RyokinError('E_LEDGER_REQUIRED', 'Rating needs a ledger to emit into',
        'ledger is missing', 'Pass the store that holds charges and adjustments.');
    }
    const valuations = this.value(events, { asOf, priceList });
    const emitted = [];
    for (const v of valuations) {
      const existing = ledger.chargesFor(v.partitionKey);
      if (existing.length > 0) {
        throw new RyokinError(
          'E_PARTITION_ALREADY_CHARGED',
          'That partition already has emitted charges',
          `partition ${v.partitionKey} has ${existing.length} charge(s) from valuation `
          + `${existing[0].valuationHash}`,
          'This distribution cannot reconcile two valuations of the same partition. Re-valuing a '
          + 'charged partition and emitting the difference as an adjustment is the hard core of '
          + 'the project and is not implemented here.',
        );
      }
      for (const line of v.lines) {
        const charge = makeCharge({
          partitionKey: v.partitionKey,
          lineKey: line.lineKey,
          kind: line.kind,
          ruleId: line.ruleId,
          priceList,
          priceListVersion: v.priceListVersion,
          quantity: line.quantity,
          amountMinor: line.amountMinor,
          emittedAt,
          valuationHash: v.valuationHash,
        });
        ledger.emitCharge(charge);
        emitted.push(charge);
      }
    }
    return { valuations, charges: emitted };
  }
}
