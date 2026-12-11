#!/usr/bin/env node
// Rates a generated corpus and prints the valuation, then demonstrates the ceiling: it tries to
// apply the retroactive correction that ships in version 2 of the generic price list, and reports
// what the engine says when asked.
//
//   node src/cli/rate.js --subscribers 200 --events-per-sub 8

import { buildSystem } from '../engine/bootstrap.js';
import { generateWindow } from '../corpus/generator.js';
import { formatMinor } from '../money.js';
import { revalue } from '../rating/revaluation.js';

function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? dflt : process.argv[i + 1];
}

const subscribers = Number(arg('subscribers', 200));
const eventsPerSub = Number(arg('events-per-sub', 8));
const profileSlug = arg('profile', 'generic');
const seed = Number(arg('seed', 20260101));

const system = buildSystem({ profileSlug });
const events = generateWindow({
  fromPeriod: '2026-01', periods: 2, subscribers, eventsPerSub, seed,
});
for (const e of events) system.events.append(e);

// Rate as the list was known in February: version 1, before the correction existed.
const asOfFebruary = '2026-02-01T00:00:00Z';
const run = system.rater.rate(system.events.all(), {
  asOf: asOfFebruary,
  emittedAt: '2026-03-01T00:00:00Z',
  ledger: system.ledger,
});

const decimals = system.store.versionAsOf(system.profile.priceList, asOfFebruary).minorDecimals;
const currency = system.store.versionAsOf(system.profile.priceList, asOfFebruary).currency;
const total = run.charges.reduce((a, c) => a + c.amountMinor, 0);

console.log('Rated %d events into %d partitions, %d charge lines.',
  events.length, run.valuations.length, run.charges.length);
console.log('  as known at   %s', asOfFebruary);
console.log('  total charged %s', formatMinor(total, { decimals, currency }));
console.log('  rules/event   %s', system.metrics.snapshot().rulesPerEvent);
console.log('');

// Now the view as of May. The correction landed in version 2, recorded in April, with validity
// reaching back to January; version 3 restates it. Either way every data partition from January
// onwards is worth less than what was charged under the February view.
const asOfMay = '2026-05-02T00:00:00Z';
const after = system.rater.value(system.events.all(), { asOf: asOfMay });
const afterTotal = after.reduce((a, v) => a + v.totalMinor, 0);
const inForce = system.store.versionAsOf(system.profile.priceList, asOfMay).version;

console.log('Re-valued under the list as known at %s (version %d in force; the second data',
  asOfMay, inForce);
console.log('tier was corrected retroactively to January by the version recorded in April):');
console.log('  valuation now  %s', formatMinor(afterTotal, { decimals, currency }));
console.log('  difference     %s', formatMinor(afterTotal - total, { decimals, currency }));
console.log('');
console.log('That difference is owed back to subscribers. Emitting it is the part that does not');
console.log('exist here:');
console.log('');
try {
  revalue();
} catch (e) {
  console.log('  %s', e.code);
  console.log('  what: %s', e.what);
  console.log('  why:  %s', e.why);
  console.log('  fix:  %s', e.fix);
}
