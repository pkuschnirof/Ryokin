// Integer money.
//
// Amounts: integer minor units. Rates: integer nano-units per unit of quantity, so 0.0035
// minor units per unit is 3_500_000. Products are computed in BigInt and reduced to a Number
// minor amount. Rounding happens in allocate(). See docs/DECISIONS.md.

import { RyokinError } from './errors.js';

export const NANO = 1_000_000_000n;

/** Validates an amount: a safe integer count of minor units. */
export function assertMinor(amount, what = 'amount') {
  if (!Number.isSafeInteger(amount)) {
    throw new RyokinError(
      'E_MONEY_NOT_INTEGER',
      'Amount is not an integer number of minor units',
      `${what} = ${String(amount)}`,
      'Amounts are integer minor units; rates are integer nano-units per unit of quantity.',
    );
  }
  return amount;
}

/** Validates a rate: a safe non-negative integer of nano-units per unit. */
export function assertRate(nanoPerUnit, what = 'rate') {
  if (!Number.isSafeInteger(nanoPerUnit) || nanoPerUnit < 0) {
    throw new RyokinError(
      'E_RATE_INVALID',
      'Rate is not a non-negative integer of nano-units per unit',
      `${what} = ${String(nanoPerUnit)}`,
      'A rate of 0.0035 minor units per unit is written 3500000.',
    );
  }
  return nanoPerUnit;
}

/** Parses a decimal rate string into integer nano-units per unit. */
export function rateFromDecimalString(s) {
  const m = /^(-?)(\d+)(?:\.(\d{1,9}))?$/.exec(String(s).trim());
  if (!m) {
    throw new RyokinError(
      'E_RATE_UNPARSEABLE',
      'Rate is not a decimal with at most 9 fractional digits',
      `received ${JSON.stringify(s)}`,
      'Rates are decimal strings such as "0.0035", or integer nano values.',
    );
  }
  const [, sign, whole, frac = ''] = m;
  const nano = Number(whole) * 1e9 + Number((frac + '000000000').slice(0, 9));
  return assertRate(sign === '-' ? -nano : nano);
}

/** Exact value of `quantity` units at `nanoPerUnit`, in nano-units, as a BigInt. */
export function exactNano(quantity, nanoPerUnit) {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new RyokinError(
      'E_QUANTITY_INVALID',
      'Quantity is not a non-negative integer',
      `quantity = ${String(quantity)}`,
      'Quantities are integers in the unit declared by the profile: bytes, seconds, passes.',
    );
  }
  assertRate(nanoPerUnit);
  return BigInt(quantity) * BigInt(nanoPerUnit);
}

/** Half-up rounding of a nano amount to whole minor units. */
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
 * Allocates the rounded total of a set of lines across those lines; the parts sum to the
 * whole exactly.
 *
 * Each line is `{ key, nano }`, `nano` being its exact value as a BigInt. The total is rounded
 * once, each line takes its floor, and leftover minor units go to the lines with the largest
 * discarded fraction, tie-broken on the line key. The result is a function of {key, nano} and
 * independent of array order.
 */
export function allocate(lines) {
  const rows = lines.map((l) => {
    if (typeof l.key !== 'string' || l.key === '') {
      throw new RyokinError('E_LINE_KEY_MISSING', 'Every line needs a stable key',
        'allocate() tie-breaks on the key, so it cannot be empty',
        'A line key is derived from its rule and scope.');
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
      // discarded fraction, compared as a positive magnitude
      fraction: abs % NANO,
    };
  });

  const allocated = parts.reduce((a, p) => a + p.minor, 0);
  let leftover = totalMinor - allocated;

  // Largest discarded fraction first, tie-broken on the key.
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
      'An unreachable state in allocate(); the invariant above prevents it.');
  }
  return { totalMinor, lines: out };
}

/** Formats minor units for display. Not used by the rating path. */
export function formatMinor(amount, { decimals = 2, currency = '' } = {}) {
  assertMinor(amount);
  const neg = amount < 0;
  const s = String(Math.abs(amount)).padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  const frac = decimals > 0 ? '.' + s.slice(s.length - decimals) : '';
  return `${neg ? '-' : ''}${whole}${frac}${currency ? ' ' + currency : ''}`;
}
