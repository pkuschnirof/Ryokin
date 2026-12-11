// Everything in the console that is worth testing lives here, as pure functions. The components
// read these and render; they hold no arithmetic of their own.
//
// The display side still works in integer minor units and only formats at the very last step. A
// console that parses an amount into a float to show it, and then sends it back, is how a rounding
// error gets into a ledger through the front door.

/** Formats integer minor units for display. Never feeds anything back into the engine. */
export function formatMinor(amount, { decimals = 2, currency = '' } = {}) {
  if (!Number.isSafeInteger(amount)) return '--';
  const neg = amount < 0;
  const s = String(Math.abs(amount)).padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  const frac = decimals > 0 ? `.${s.slice(s.length - decimals)}` : '';
  return `${neg ? '-' : ''}${whole}${frac}${currency ? ` ${currency}` : ''}`;
}

/** Splits a partition key back into its parts for display. */
export function describePartition(key) {
  const [subscriber, periodId, tail] = String(key).split('|');
  const dims = {};
  if (tail && tail !== '*') {
    for (const pair of tail.split('&')) {
      const i = pair.indexOf('=');
      if (i > 0) dims[pair.slice(0, i)] = pair.slice(i + 1);
    }
  }
  return { subscriber, periodId, dims };
}

/** Groups a version's rules by aspect, so layering is visible instead of inferred from a list. */
export function rulesByAspect(rules = []) {
  const out = { price: [], allowance: [], cap: [], commitment: [] };
  for (const r of rules) if (out[r.aspect]) out[r.aspect].push(r);
  for (const k of Object.keys(out)) {
    out[k].sort((a, b) => (a.precedence !== b.precedence
      ? b.precedence - a.precedence
      : String(a.id).localeCompare(String(b.id))));
  }
  return out;
}

/** A validity window as a short string. Unbounded sides read as a dash, not as "null". */
export function windowLabel(valid = {}) {
  const from = valid.from ? valid.from.slice(0, 10) : '--';
  const to = valid.to ? valid.to.slice(0, 10) : '--';
  return `${from} to ${to}`;
}

/** True when a rule's validity starts before the version that carries it was recorded. */
export function isRetroactive(rule, recordedFrom) {
  if (!rule?.valid?.from || !recordedFrom) return false;
  return rule.valid.from < recordedFrom;
}

/**
 * Summarises an invariant check for the header: how many partitions drift, and by how much in
 * total. Drift is signed -- money owed back and money under-charged are different problems and
 * netting them would hide both.
 */
export function summariseInvariant(result) {
  const failures = result?.failures ?? [];
  const owedBack = failures.filter((f) => (f.drift ?? 0) > 0);
  const underCharged = failures.filter((f) => (f.drift ?? 0) < 0);
  return {
    ok: Boolean(result?.ok),
    checked: result?.checked ?? 0,
    failing: failures.length,
    owedBackCount: owedBack.length,
    owedBackMinor: owedBack.reduce((a, f) => a + (f.drift ?? 0), 0),
    underChargedCount: underCharged.length,
    underChargedMinor: underCharged.reduce((a, f) => a + (f.drift ?? 0), 0),
  };
}

/** The four error fields, in the order they are useful, with nothing invented when absent. */
export function describeError(payload) {
  const e = payload?.error;
  if (!e) return null;
  return {
    code: e.code ?? 'E_UNKNOWN',
    what: e.what ?? '',
    why: e.why ?? '',
    fix: e.fix ?? '',
  };
}
