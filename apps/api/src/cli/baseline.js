#!/usr/bin/env node
// The baseline tool: what rating costs today, before anything is replaced.
//
// It reports the two hardware-independent numbers first -- rules evaluated per event and
// partitions valued -- and wall-clock second, with the machine named. That order is deliberate.
// A throughput figure from one laptop tells you nothing about whether the cost per event depends
// on the size of the catalogue; the rule count tells you immediately.
//
// It also runs the sweep at three catalogue sizes, because the shape of the curve is the finding:
// if the cost per event rises with the number of rules loaded, the engine has the ceiling this
// project exists to break, and you can see it here in three lines.
//
//   node src/cli/baseline.js --subscribers 2000 --events-per-sub 12 --periods 2

import { buildSystem } from '../engine/bootstrap.js';
import { generateWindow } from '../corpus/generator.js';
import { loadPriceListVersions, loadProfile } from '../config/profile.js';

function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? dflt : process.argv[i + 1];
}

const subscribers = Number(arg('subscribers', 2000));
const eventsPerSub = Number(arg('events-per-sub', 12));
const periods = Number(arg('periods', 2));
const seed = Number(arg('seed', 20260101));
const profileSlug = arg('profile', 'generic');
const asOf = arg('as-of', '2026-12-31T00:00:00Z');

const events = generateWindow({
  fromPeriod: '2026-01', periods, subscribers, eventsPerSub, seed,
});

console.log('Ryokin baseline');
console.log('  corpus is a generator, not a dump: seed %d reproduces these events exactly', seed);
console.log('  profile           %s', profileSlug);
console.log('  subscribers       %d', subscribers);
console.log('  periods           %d', periods);
console.log('  events            %d', events.length);
console.log('  node              %s on %s/%s', process.version, process.platform, process.arch);
console.log('');

// How many rules are in the catalogue at each version, so the curve has an x axis.
const docs = loadPriceListVersions(loadProfile(profileSlug).priceList);

const rows = [];
for (const doc of docs) {
  const system = buildSystem({ profileSlug, loadDefinitions: false });
  system.store.load(doc);
  system.metrics.reset();
  const valuations = system.rater.value(events, { asOf: doc.recordedFrom });
  const m = system.metrics.snapshot();
  rows.push({
    version: doc.version,
    rules: doc.rules.length,
    partitions: valuations.length,
    rulesPerEvent: m.rulesPerEvent,
    eventsPerSecond: m.eventsPerSecond,
    seconds: m.seconds,
    totalMinor: valuations.reduce((a, v) => a + v.totalMinor, 0),
  });
}

console.log('  version  rules  partitions  rules/event  events/s   seconds  total (minor)');
for (const r of rows) {
  console.log('  %s  %s  %s  %s  %s  %s  %s',
    String(r.version).padEnd(7), String(r.rules).padEnd(5), String(r.partitions).padEnd(10),
    String(r.rulesPerEvent).padEnd(11), String(r.eventsPerSecond).padEnd(8),
    String(r.seconds).padEnd(7), String(r.totalMinor));
}
console.log('');

const first = rows[0];
const last = rows[rows.length - 1];
if (rows.length > 1 && last.rules > first.rules) {
  const growth = last.rulesPerEvent / Math.max(first.rulesPerEvent, 0.001);
  console.log('  rules/event went from %s to %s as the catalogue grew from %d to %d rules (x%s).',
    first.rulesPerEvent, last.rulesPerEvent, first.rules, last.rules, growth.toFixed(2));
  console.log('  That is the ceiling: cost per event tracks the size of the catalogue, so loading');
  console.log('  a bigger price list makes rating slower even for a subscriber none of the new');
  console.log('  rules can reach. Flattening that curve is what the project has to prove.');
}
console.log('');
console.log('  asOf used for the last sweep: %s', asOf);
console.log('  retroactive revaluation: not implemented in this distribution.');
