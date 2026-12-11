// Charges and adjustments.
//
// A charge, once emitted, is immutable. It is never corrected in place: if the valuation of its
// partition changes, the difference goes out as a separate ADJUSTMENT. That is not a stylistic
// preference -- a charge that has been invoiced has left the building, and editing it would make
// the invoice and the ledger disagree with no record of when or why.
//
// So the state of a partition is three things that must always agree:
//
//   the VALUATION   -- what the partition is worth under the price list as we see it now
//   the CHARGES     -- what was emitted, immutably, at some earlier view
//   the ADJUSTMENTS -- the deltas that reconcile the two
//
// and the invariant that binds them, which the project has to hold at every instant:
//
//   sum(charges) + sum(adjustments) == valuation
//
// This module defines the records and the invariant check. Emitting adjustments is the hard core
// and is not implemented in this distribution.

import { RyokinError } from '../errors.js';
import { assertMinor } from '../money.js';
import { assertInstant } from '../time.js';

/** Why an adjustment exists. The policy for a negative one is declared, never defaulted. */
export const ADJUSTMENT_REASONS = Object.freeze([
  'price_correction',   // a price-list version changed the valuation of a closed period
  'late_event',         // an event arrived after its period was valued
  'policy',             // a declared policy moved money without a price or usage change
]);

export const NEGATIVE_ADJUSTMENT_POLICIES = Object.freeze([
  // Decided: a negative adjustment against an invoiced period goes out as a credit note. It is
  // the only one of the three that leaves a document the subscriber can see and an auditor can
  // follow. See docs/DECISIONS.md.
  'credit_note',
  'offset_open_period',
  'park_for_review',
]);

export function makeCharge({
  partitionKey, lineKey, kind, ruleId, priceList, priceListVersion,
  quantity, amountMinor, emittedAt, valuationHash,
}) {
  assertMinor(amountMinor, 'charge amount');
  assertInstant(emittedAt, 'charge emittedAt');
  if (typeof lineKey !== 'string' || lineKey === '') {
    throw new RyokinError('E_CHARGE_LINE_KEY_MISSING', 'Charge has no line key',
      `partition ${partitionKey}`,
      'The line key identifies what the charge is for, independently of the order lines were '
      + 'produced in. Rounding allocation and adjustment matching both depend on it.');
  }
  return Object.freeze({
    partitionKey, lineKey, kind, ruleId,
    priceList, priceListVersion,
    quantity, amountMinor, emittedAt, valuationHash,
    immutable: true,
  });
}

export function makeAdjustment({
  partitionKey, amountMinor, reason, policy, fromValuationHash, toValuationHash,
  priceListVersionFrom, priceListVersionTo, emittedAt,
}) {
  assertMinor(amountMinor, 'adjustment amount');
  assertInstant(emittedAt, 'adjustment emittedAt');
  if (!ADJUSTMENT_REASONS.includes(reason)) {
    throw new RyokinError('E_ADJUSTMENT_REASON_UNKNOWN', 'No such adjustment reason',
      `reason = ${JSON.stringify(reason)}`, `Known reasons: ${ADJUSTMENT_REASONS.join(', ')}.`);
  }
  if (amountMinor < 0 && !NEGATIVE_ADJUSTMENT_POLICIES.includes(policy)) {
    throw new RyokinError('E_NEGATIVE_ADJUSTMENT_POLICY_MISSING',
      'A negative adjustment needs a declared policy',
      `partition ${partitionKey}, amount ${amountMinor}, policy ${JSON.stringify(policy)}`,
      `Declare one of: ${NEGATIVE_ADJUSTMENT_POLICIES.join(', ')}. The engine will not pick for `
      + 'you, because which one is right depends on the vertical and not on the arithmetic.');
  }
  return Object.freeze({
    // The identity of an adjustment is the partition plus the pair of valuations it bridges.
    // Re-emitting it is therefore recognisable as a duplicate without a lock and without a
    // transaction log -- which is how exactly-once is meant to be reached in task 7.
    idempotencyKey: `${partitionKey}::${fromValuationHash}->${toValuationHash}`,
    partitionKey, amountMinor, reason, policy,
    fromValuationHash, toValuationHash,
    priceListVersionFrom, priceListVersionTo,
    emittedAt,
  });
}

/**
 * The invariant: emitted charges plus emitted adjustments equal the current valuation.
 *
 * Returns the three numbers rather than a boolean, because when it fails the useful thing is the
 * drift and not the fact.
 */
export function checkSumInvariant({ charges, adjustments, valuationMinor }) {
  const charged = charges.reduce((a, c) => a + c.amountMinor, 0);
  const adjusted = adjustments.reduce((a, c) => a + c.amountMinor, 0);
  const emitted = charged + adjusted;
  return {
    ok: emitted === valuationMinor,
    charged,
    adjusted,
    emitted,
    valuationMinor,
    drift: emitted - valuationMinor,
  };
}
