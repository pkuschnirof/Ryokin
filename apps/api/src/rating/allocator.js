// Valuing a partition. This is where the running aggregate lives, and it is the reason a charge
// cannot be computed one event at a time.
//
// The order of application is fixed and declared:
//
//   1. ALLOWANCE reduces the chargeable quantity. Units granted for free do not consume tier
//      capacity either -- a subscriber with 500 free minutes starts the first paid tier at minute
//      501, not at minute 1. That is a modelling choice, it is the common one, and it is written
//      down here rather than left to whoever reads the code next.
//   2. The PRICE aspect prices the chargeable quantity. Graduated tiers are measured against the
//      partition's running cumulative chargeable quantity, so where an event lands depends on
//      everything before it in canonical order.
//   3. A CAP limits the partition total from above, as a single balancing line.
//   4. A COMMITMENT raises it from below, as a single shortfall line.
//
// Rounding happens once, over the priced lines, through money.allocate(). Cap and commitment are
// whole minor amounts by definition and are applied after rounding, so the total stays exact.
//
// ALLOWANCE, CAP and COMMITMENT are properties of the PARTITION, not of an event, so they are
// resolved once against a probe built from the partition itself. A rule of those aspects may
// therefore only be scoped by attributes the partition actually fixes; scoping a cap by something
// that varies inside a partition is rejected rather than silently resolved against whichever
// event happened to be first.

import { createHash } from 'node:crypto';
import { RyokinError } from '../errors.js';
import { exactNano, allocate, NANO, assertMinor } from '../money.js';
import { canonicalOrder, periodInterval } from '../time.js';

function priceTiers(rule, from, quantity) {
  // Prices `quantity` units that start at cumulative position `from`, returning one entry per
  // tier the span touches. Exact, in nano; no rounding here.
  if (rule.kind === 'flat') {
    return [{ tier: 0, units: quantity, nano: exactNano(quantity, rule.nanoPerUnit) }];
  }
  const out = [];
  let pos = from;
  let left = quantity;
  for (let i = 0; i < rule.tiers.length && left > 0; i += 1) {
    const t = rule.tiers[i];
    const ceiling = t.upTo === null ? Infinity : t.upTo;
    if (pos >= ceiling) continue;
    const room = ceiling === Infinity ? left : Math.min(left, ceiling - pos);
    if (room <= 0) continue;
    out.push({ tier: i, units: room, nano: exactNano(room, t.nanoPerUnit) });
    pos += room;
    left -= room;
  }
  if (left > 0) {
    throw new RyokinError('E_TIERS_EXHAUSTED', 'Quantity ran past the last tier',
      `rule ${rule.id} left ${left} units unpriced`,
      'The last tier must be unbounded; loadVersion should have refused this rule.');
  }
  return out;
}

function probeFor(partition, profile) {
  const probe = {
    id: `probe:${partition.subscriber}:${partition.periodId}`,
    subscriber: partition.subscriber,
    eventTime: periodInterval(partition.periodId).from,
    quantity: 0,
  };
  for (const [k, v] of Object.entries(partition.dims)) probe[k] = v;
  return probe;
}

function assertPartitionScoped(rule, profile, partition) {
  const allowed = new Set(['subscriber', ...profile.aggregateBy]);
  for (const k of Object.keys(rule.scope)) {
    if (!allowed.has(k)) {
      throw new RyokinError('E_PARTITION_ASPECT_SCOPE_TOO_FINE',
        'An allowance, cap or commitment is scoped by something that varies inside a partition',
        `rule ${rule.id} (${rule.aspect}) is scoped by ${k}, but partitions of profile `
        + `${profile.slug} only fix [subscriber, ${profile.aggregateBy.join(', ')}]`,
        'Either widen the rule to the partition, or make the profile aggregate by that attribute '
        + 'too. Resolving it against whichever event came first would make the valuation depend on '
        + 'arrival order, which is exactly what this engine refuses to do.');
    }
  }
}

/**
 * Values one partition under the price list as known at `asOf`.
 *
 * Returns the lines, the total, and a hash of the valuation. The hash is what makes an adjustment
 * identifiable later: an adjustment bridges one valuation to another, so re-emitting it is
 * recognisable as a duplicate without a lock.
 */
export function valuePartition({ partition, partitionKey, events, store, priceList, asOf, profile }) {
  const ordered = canonicalOrder(events);
  const probe = probeFor(partition, profile);

  const allowanceRes = store.resolve(priceList, 'allowance', probe, asOf);
  const capRes = store.resolve(priceList, 'cap', probe, asOf);
  const commitRes = store.resolve(priceList, 'commitment', probe, asOf);
  for (const r of [allowanceRes.rule, capRes.rule, commitRes.rule]) {
    if (r) assertPartitionScoped(r, profile, partition);
  }

  let allowanceLeft = allowanceRes.rule ? allowanceRes.rule.freeUnits : 0;
  const allowanceGranted = allowanceLeft;

  // lineKey -> accumulated exact nano and units. Keyed by content, never by position.
  const buckets = new Map();
  const add = (lineKey, kind, ruleId, units, nano) => {
    const b = buckets.get(lineKey) ?? { lineKey, kind, ruleId, units: 0, nano: 0n };
    b.units += units;
    b.nano += nano;
    buckets.set(lineKey, b);
  };

  let cumulativeChargeable = 0;
  let version = null;

  for (const ev of ordered) {
    const res = store.resolve(priceList, 'price', ev, asOf);
    version = res.version;
    if (!res.rule) {
      throw new RyokinError('E_NO_PRICE', 'No price rule reaches this event',
        `event ${ev.id} at ${ev.eventTime} in partition ${partitionKey}`,
        'Every event must be priced by exactly one rule. Add a catch-all rule in the base layer '
        + 'with an empty scope, or narrow the ingestion.');
    }

    let qty = ev.quantity;
    if (allowanceLeft > 0 && qty > 0) {
      const free = Math.min(allowanceLeft, qty);
      allowanceLeft -= free;
      qty -= free;
      add(`allowance:${allowanceRes.rule.id}`, 'allowance', allowanceRes.rule.id, free, 0n);
    }
    if (qty === 0) continue;

    for (const part of priceTiers(res.rule, cumulativeChargeable, qty)) {
      add(`price:${res.rule.id}:t${part.tier}`, res.rule.kind, res.rule.id, part.units, part.nano);
    }
    cumulativeChargeable += qty;
  }

  const priced = [...buckets.values()];
  const rounded = allocate(priced.map((b) => ({ key: b.lineKey, nano: b.nano })));
  const byKey = new Map(rounded.lines.map((l) => [l.key, l.minor]));

  const lines = priced.map((b) => ({
    lineKey: b.lineKey,
    kind: b.kind,
    ruleId: b.ruleId,
    quantity: b.units,
    amountMinor: byKey.get(b.lineKey),
  }));

  let total = rounded.totalMinor;

  if (capRes.rule && total > capRes.rule.maxAmountMinor) {
    const delta = capRes.rule.maxAmountMinor - total;
    lines.push({
      lineKey: `cap:${capRes.rule.id}`,
      kind: 'cap',
      ruleId: capRes.rule.id,
      quantity: 0,
      amountMinor: assertMinor(delta, 'cap balancing line'),
    });
    total = capRes.rule.maxAmountMinor;
  }

  if (commitRes.rule && total < commitRes.rule.minAmountMinor) {
    const delta = commitRes.rule.minAmountMinor - total;
    lines.push({
      lineKey: `commitment:${commitRes.rule.id}`,
      kind: 'commitment',
      ruleId: commitRes.rule.id,
      quantity: 0,
      amountMinor: assertMinor(delta, 'commitment shortfall line'),
    });
    total = commitRes.rule.minAmountMinor;
  }

  lines.sort((a, b) => (a.lineKey < b.lineKey ? -1 : a.lineKey > b.lineKey ? 1 : 0));

  const sum = lines.reduce((a, l) => a + l.amountMinor, 0);
  if (sum !== total) {
    throw new RyokinError('E_VALUATION_NOT_BALANCED', 'Lines do not sum to the partition total',
      `lines sum to ${sum}, total is ${total}, partition ${partitionKey}`,
      'This is a bug in the allocator; it must never happen.');
  }

  return {
    partitionKey,
    priceList,
    priceListVersion: version ? version.version : (allowanceRes.version?.version ?? null),
    asOf,
    eventCount: ordered.length,
    allowanceGranted,
    allowanceUnused: allowanceLeft,
    chargeableQuantity: cumulativeChargeable,
    lines,
    totalMinor: total,
    valuationHash: hashValuation(partitionKey, lines, total),
  };
}

/** Content hash of a valuation: the lines as they stand, plus the total. Order-independent. */
export function hashValuation(partitionKey, lines, totalMinor) {
  const h = createHash('sha256');
  h.update(partitionKey);
  h.update(' ');
  for (const l of [...lines].sort((a, b) => (a.lineKey < b.lineKey ? -1 : 1))) {
    h.update(`${l.lineKey}|${l.quantity}|${l.amountMinor} `);
  }
  h.update(`=${totalMinor}`);
  return h.digest('hex').slice(0, 16);
}

export { NANO };
