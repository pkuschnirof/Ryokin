#!/usr/bin/env node
// Starts the HTTP surface. Nothing is seeded: ingest events and rate them, or point the console
// at it. RYOKIN_PROFILE picks the instance profile; without it the embedded generic one is used.

import { buildSystem } from '../engine/bootstrap.js';
import { createServer } from '../http/server.js';

const port = Number(process.env.PORT ?? 4100);
const system = buildSystem();
const server = createServer(system);

server.listen(port, () => {
  console.log('Ryokin listening on http://127.0.0.1:%d/api', port);
  console.log('  profile    %s (%s)', system.profile.slug, system.profile.name);
  console.log('  price list %s, %d version(s) loaded',
    system.profile.priceList, system.store.allVersions(system.profile.priceList).length);
  console.log('  partitions aggregate by subscriber x period x [%s]',
    system.profile.aggregateBy.join(', '));
  console.log('');
  console.log('  retroactive revaluation is NOT implemented: POST /api/revaluations answers 501');
  console.log('  with the reason. That gap is the project.');
});
