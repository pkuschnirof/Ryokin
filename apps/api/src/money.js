// Money. There is exactly one representation in this engine and no floating point anywhere
// on the rating path.
//
//   AMOUNTS are integer counts of MINOR UNITS (cents, if the currency has two decimals).
//   RATES are integer NANO-UNITS PER UNIT OF QUANTITY: a rate of 0.0035 minor units per byte
//   is stored as 3_500_000 nano. Nine decimal digits of rate precision is far more than any
//   published tariff uses, and it keeps every multiplication exact.
//
// Why nano and not a decimal library: quantity * rate must be exact, and a quantity can be
// large (bytes in a month easily exceeds 2^40). quantity * nanoPerUnit therefore overflows
// the safe integer range of a double, so the multiplication is done in BigInt and only the
// final minor-unit amount -- which is small -- comes back as a Number.
//
// The one place rounding happens is `allocate`, and it is the reason this file exists: the
// sum of the rounded line amounts must equal the rounded total, exactly, always.

import { RyokinError } from './errors.js';

export const NANO = 1_000_000_000n;

/** Asserts an amount is a safe integer count of minor units. */
export function assertMinor(amount, what = 'amount') {
  if (!Number.isSafeInteger(amount)) {
    throw new RyokinError(
      'E_MONEY_NOT_INTEGER',
      'Amount is not an integer number of minor units',
      `${what} = ${String(amount)}`,
      'Amounts are integer minor units. Rates are integer nano-units per unit of quantity.',
    );
  }
  return amount;
}

/** Asserts a rate is a safe non-negative integer count of nano-units per unit. */
export function assertRate(nanoPerUnit, what = 'rate') {
  if (!Number.isSafeInteger(nanoPerUnit) || nanoPerUnit < 0) {
    throw new RyokinError(
      'E_RATE_INVALID',
      'Rate is not a non-negative integer of nano-units per unit',
      `${what} = ${String(nanoPerUnit)}`,
      'Express 0.0035 minor units per unit as 3500000.',
    );
  }
  return nanoPerUnit;
}

/** Parses a decimal rate written as a string ("0.0035") into integer nano-units per unit. */
export function rateFromDecimalString(s) {
  const m = /^(-?)(\d+)(?:\.(\d{1,9}))?$/.exec(String(s).trim());
  if (!m) {
    throw new RyokinError(
      'E_RATE_UNPARSEABLE',
      'Rate is not a decimal with at most 9 fractional digits',
      `received ${JSON.stringify(s)}`,
      'Write rates as decimal strings, e.g. "0.0035", or as integer nano directly.',
    );
  }
  const [, sign, whole, frac = ''] = m;
  const nano = Number(whole) * 1e9 + Number((frac + '000000000').slice(0, 9));
  return assertRate(sign === '-' ? -nano : nano);
}

/**
 * Exact value of `quantity` units at `nanoPerUnit`, in nano-units, as a BigInt.
 * No rounding happens here on purpose: rounding is a property of a whole partition,
 * not of one line, so it is deferred to `allocate`.
 */
export function exactNano(quantity, nanoPerUnit) {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new RyokinError(
      'E_QUANTITY_INVALID',
      'Quantity is not a non-negative integer',
      `quantity = ${String(quantity)}`,
      'Quantities are integers in the unit declared by the profile (bytes, seconds, passes).',
    );
  }
  assertRate(nanoPerUnit);
  return BigInt(quantity) * BigInt(nanoPerUnit);
}

/** Half-up rounding of a nano amount to whole minor units. Returns a Number. */
export function nanoToMinor(nano) {
  const neg = nano < 0n;
  const abs = neg ? -nano : nano;
  const whole = abs / NANO;
  const rem = abs % NANO;
  const rounded = rem * 2n >= NANO ? whole + 1n : whole;
  const out = Number(neg ? -rounded : rounded);
  return assertMinor(out, 'rounded amount');
}

/**
 * Allocates the rounded total of a set of lines across those lines so that the parts sum to
 * the whole, exactly.
 *
 * Each input line is `{ key, nano }` where `nano` is its exact value as a BigInt. The total is
 * rounded once; each line takes its floor; the leftover minor units are handed out one at a
 * time to the lines with the largest discarded fraction.
 *
 * The tie-break is the line KEY, not the position in the array. That is deliberate and it is
 * the whole point of this function: the allocation has to be a function of the CONTENT of the
 * partition. If it depended on traversal order, revaluing a partition that no price change
 * touched could move a minor unit from one line to another and emit an adjustment of one cent
 * that corresponds to nothing. One cent per partition per cycle is noise that buries the real
 * adjustments.
 */
export function allocate(lines) {
  const rows = lines.map((l) => {
    if (typeof l.key !== 'string' || l.key === '') {
      throw new RyokinError('E_LINE_KEY_MISSING', 'Every line needs a stable key',
        'allocate() tie-breaks on the key, so it cannot be empty',
        'Give each line a key derived from its rule and scope.');
    }
    return { key: l.key, nano: l.nano };
  });

  const totalNano = rows.reduce((a, r) => a + r.nano, 0n);
  const totalMinor = nanoToMinor(totalNano);

  const parts = rows.map((r) => {
    const neg = r.nano < 0n;
    const abs = neg ? -r.nano : r.nano;
    const floorAbs = abs / NANO;
    return {
      key: r.key,
      nano: r.nano,
      minor: Number(neg ? -floorAbs : floorAbs),
      // discarded fraction, always compared as a positive magnitude
      fraction: abs % NANO,
    };
  });

  const allocated = parts.reduce((a, p) => a + p.minor, 0);
  let leftover = totalMinor - allocated;

  // Largest discarded fraction first; the key breaks every tie, so the result is a pure
  // function of {key, nano} and cannot depend on the order the lines arrived in.
  const order = [...parts].sort((a, b) => {
    if (a.fraction !== b.fraction) return a.fraction > b.fraction ? -1 : 1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  const step = leftover >= 0 ? 1 : -1;
  let i = 0;
  while (leftover !== 0) {
    if (order.length === 0) break;
    order[i % order.length].minor += step;
    leftover -= step;
    i += 1;
  }

  const byKey = new Map(parts.map((p) => [p.key, p.minor]));
  const out = rows.map((r) => ({ key: r.key, nano: r.nano, minor: byKey.get(r.key) }));
  const sum = out.reduce((a, l) => a + l.minor, 0);
  if (sum !== totalMinor) {
    throw new RyokinError('E_ALLOCATION_BROKEN', 'Allocated parts do not sum to the total',
      `parts sum to ${sum}, total is ${totalMinor}`,
      'This is a bug in allocate(); it must never happen.');
  }
  return { totalMinor, lines: out };
}

/** Formats minor units for display only. Never used on the rating path. */
export function formatMinor(amount, { decimals = 2, currency = '' } = {}) {
  assertMinor(amount);
  const neg = amount < 0;
  const s = String(Math.abs(amount)).padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  const frac = decimals > 0 ? '.' + s.slice(s.length - decimals) : '';
  return `${neg ? '-' : ''}${whole}${frac}${currency ? ' ' + currency : ''}`;
}
