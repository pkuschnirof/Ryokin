#!/usr/bin/env node
// Prints a slice of the generated corpus so it can be eyeballed, and proves the generator is
// deterministic by generating the same slice twice and comparing.
//
//   node src/cli/corpus.js --subscribers 3 --events-per-sub 4

import { createHash } from 'node:crypto';
import { generatePeriod } from '../corpus/generator.js';
import { arrivedLate } from '../model/events.js';

function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? dflt : process.argv[i + 1];
}

const opts = {
  periodId: arg('period', '2026-02'),
  subscribers: Number(arg('subscribers', 3)),
  eventsPerSub: Number(arg('events-per-sub', 4)),
  seed: Number(arg('seed', 20260101)),
};

const a = generatePeriod(opts);
const b = generatePeriod(opts);

const hash = (xs) => createHash('sha256').update(JSON.stringify(xs)).digest('hex').slice(0, 16);

console.log('Corpus slice: %s, %d subscribers, seed %d', opts.periodId, opts.subscribers, opts.seed);
console.log('  events       %d', a.length);
console.log('  hash         %s', hash(a));
console.log('  deterministic %s', hash(a) === hash(b) ? 'yes (two runs, same hash)' : 'NO -- BUG');
console.log('  arrived late %d of %d', a.filter((e) => arrivedLate(e, { graceSeconds: 3600 })).length, a.length);
console.log('');
console.log('  Emitted in ARRIVAL order on purpose. Anything downstream that assumes they come');
console.log('  sorted by event time is a bug this corpus is meant to expose.');
console.log('');

for (const e of a.slice(0, 12)) {
  console.log('  %s  event %s  recorded %s  %s %-7s qty %s',
    e.id.padEnd(26), e.eventTime, e.recordedAt,
    arrivedLate(e, { graceSeconds: 3600 }) ? 'LATE' : '    ',
    e.product, String(e.quantity).padStart(12));
}
