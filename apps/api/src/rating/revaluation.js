// Retroactive revaluation. NOT IMPLEMENTED HERE, on purpose, and this file says why rather than
// not existing -- a missing module reads like an oversight, and this is the opposite of one.
//
// Everything the rest of the engine does is a pure function of (events, price list, asOf). This is
// the one operation that is not: it compares a valuation against money that has already left the
// building, and emits the difference. That makes it the hard core, and it is hard for four
// reasons that are worth writing down before anyone starts:
//
//   1. THE UNIT IS THE PARTITION, NOT THE EVENT. Tiers, allowances, caps and commitments make a
//      charge depend on the running aggregate, so correcting a rate that touches the third event
//      can move the four-thousandth into a different tier. There is no such thing as re-valuing
//      one event.
//
//   2. BUT NOT EVERY PARTITION. Twelve million of them. The set that a price-list delta actually
//      reaches has to be computed, and a rule's reach is a PREDICATE over attributes, not a key --
//      so it is an inverted-index problem, and the selector has to be neither short (money left
//      uncorrected) nor long (partitions re-valued for nothing, and the cost of a correction
//      drifting back towards the cost of everything).
//
//   3. EXACTLY ONCE. A charge that was invoiced is immutable, so the difference goes out as an
//      adjustment -- once, even if the revaluation is triggered twice, even if the process dies
//      mid-batch, even if two corrections land on the same partition concurrently. The identity
//      of an adjustment is therefore the partition plus the pair of valuation hashes it bridges
//      (see model/charges.js), so a duplicate is recognisable without a lock.
//
//   4. IT FAILS SILENTLY AND IT FAILS IN MONEY. A lost adjustment throws nothing and breaks no
//      test. It is revenue that was never billed, or billed twice, and it surfaces in an audit
//      months later with no way to reconstruct when it broke.
//
// The invariant that has to hold at every instant, for every partition, and be checked rather
// than sampled:
//
//   sum(charges) + sum(adjustments) == valuation under the current view of the price list
//
// And the decision that is not the algorithm's to make: when a revaluation produces a NEGATIVE
// adjustment against a period that was already invoiced, this engine emits a CREDIT NOTE. That is
// decided, written in docs/DECISIONS.md, and carried in the price-list header as
// `negativeAdjustmentPolicy` so the project cannot default it by omission. The other two options
// -- offsetting against the open period, or parking the partition for human review -- stay in the
// vocabulary because some verticals need them, but they are not the default.

import { NotImplementedHere } from '../errors.js';

export const REVALUATION_NOT_IMPLEMENTED = 'E_REVALUATION_NOT_IMPLEMENTED';

/**
 * Would re-value the partitions a price-list delta reaches and emit the difference.
 * Throws, with the reason, until the project builds it.
 */
export function revalue() {
  throw new NotImplementedHere(
    REVALUATION_NOT_IMPLEMENTED,
    'Retroactive revaluation is not implemented in this distribution',
    'Correcting a price list with retroactive validity requires selecting the partitions the '
    + 'delta reaches, re-valuing them, and emitting the difference exactly once. None of those '
    + 'three exist here.',
    'Today the only way to correct a closed period is to take the system down and re-rate it '
    + 'whole, for everyone. Replacing that is the core of the project.',
  );
}

/**
 * Would compute which partitions two price-list versions disagree about, without scanning all of
 * them. Throws: there is no inverted index over rule scopes in this distribution.
 */
export function selectAffectedPartitions() {
  throw new NotImplementedHere(
    'E_PARTITION_SELECTION_NOT_IMPLEMENTED',
    'Partition selection from a price-list delta is not implemented',
    'A rule reaches events through a predicate over attributes, so the set of partitions it '
    + 'touches cannot be looked up; it has to be indexed in reverse.',
    'The only correct answer available here is "all of them", which is why a correction costs a '
    + 'full re-rate.',
  );
}
