import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { generatePeriod } from '../src/corpus/generator.js';

async function startServer() {
  const system = buildSystem({ profileSlug: 'generic' });
  const app = createServer(system);
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

test('status states what this instance implements, including what it does not', async () => {
  const t = await startServer();
  try {
    const res = await t.call('/status');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.profile, 'generic');
    assert.equal(res.json.implemented.rating, true);
    assert.equal(res.json.implemented.retroactiveRevaluation, false);
    assert.equal(res.json.implemented.partitionSelection, false);
  } finally { await t.close(); }
});

test('the retroactive revaluation route answers 501 with the reason, not 404', async () => {
  // The route exists so the gap is part of the published surface. A 404 would read like a typo.
  const t = await startServer();
  try {
    const res = await t.call('/revaluations', { method: 'POST', body: {} });
    assert.equal(res.status, 501);
    assert.equal(res.json.error.code, 'E_REVALUATION_NOT_IMPLEMENTED');
    assert.ok(res.json.error.what);
    assert.ok(res.json.error.why);
    assert.ok(res.json.error.fix);
  } finally { await t.close(); }
});

test('ingesting, rating and reading back a partition works end to end', async () => {
  const t = await startServer();
  try {
    const events = generatePeriod({
      periodId: '2026-02', subscribers: 20, eventsPerSub: 4, seed: 101,
    });
    const ing = await t.call('/events', { method: 'POST', body: events });
    assert.equal(ing.status, 200);
    assert.equal(ing.json.appended, events.length);

    // Re-ingesting the same batch appends nothing.
    const again = await t.call('/events', { method: 'POST', body: events });
    assert.equal(again.json.appended, 0);
    assert.equal(again.json.duplicates, events.length);

    const run = await t.call('/rating-runs', {
      method: 'POST',
      body: { asOf: '2026-02-20T00:00:00Z', emittedAt: '2026-03-01T00:00:00Z' },
    });
    assert.equal(run.status, 200);
    assert.ok(run.json.partitions > 0);
    assert.ok(run.json.charges > 0);

    const parts = await t.call('/partitions');
    assert.equal(parts.json.partitions.length, run.json.partitions);

    const key = parts.json.partitions[0].partitionKey;
    const one = await t.call(`/partitions/${encodeURIComponent(key)}`);
    assert.equal(one.status, 200);
    assert.ok(one.json.charges.length > 0);
    assert.equal(one.json.adjustments.length, 0);
  } finally { await t.close(); }
});

test('the invariant route holds after rating and breaks when the view moves forward', async () => {
  const t = await startServer();
  try {
    const events = generatePeriod({
      periodId: '2026-02', subscribers: 30, eventsPerSub: 5, seed: 202,
    });
    await t.call('/events', { method: 'POST', body: events });
    await t.call('/rating-runs', {
      method: 'POST',
      body: { asOf: '2026-02-20T00:00:00Z', emittedAt: '2026-03-01T00:00:00Z' },
    });

    const atFebruary = await t.call('/invariant', {
      method: 'POST', body: { asOf: '2026-02-20T00:00:00Z' },
    });
    assert.equal(atFebruary.json.ok, true);

    // Version 2 corrected the second data tier retroactively, so every data partition now owes
    // money back and the invariant fails by exactly that amount.
    const atApril = await t.call('/invariant', {
      method: 'POST', body: { asOf: '2026-04-20T00:00:00Z' },
    });
    assert.equal(atApril.json.ok, false);
    assert.ok(atApril.json.failures.length > 0);
    assert.ok(atApril.json.failures.every((f) => f.drift > 0), 'all drift is money owed back');
  } finally { await t.close(); }
});

test('loading an ambiguous price list is refused over HTTP with the conflict named', async () => {
  const t = await startServer();
  try {
    const res = await t.call('/pricelists', {
      method: 'POST',
      body: {
        priceList: 'other', version: 1, recordedFrom: '2026-01-01T00:00:00Z',
        layers: [{ name: 'base', precedence: 100 }],
        rules: [
          {
            id: 'a', layer: 'base', kind: 'flat', scope: { product: 'data' },
            valid: { from: null, to: null }, rate: '0.01',
          },
          {
            id: 'b', layer: 'base', kind: 'flat', scope: { product: 'data' },
            valid: { from: null, to: null }, rate: '0.02',
          },
        ],
      },
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, 'E_RULE_CONFLICT');
    assert.match(res.json.error.why, /\ba\b/);
    assert.match(res.json.error.why, /\bb\b/);
  } finally { await t.close(); }
});

test('an unknown route says so with a code instead of an empty 404 body', async () => {
  const t = await startServer();
  try {
    const res = await t.call('/nope');
    assert.equal(res.status, 404);
    assert.equal(res.json.error.code, 'E_NO_ROUTE');
    assert.match(res.json.error.fix, /status/);
  } finally { await t.close(); }
});

test('metrics report rules per event, which is the number that cannot be hidden', async () => {
  const t = await startServer();
  try {
    const events = generatePeriod({
      periodId: '2026-02', subscribers: 10, eventsPerSub: 3, seed: 303,
    });
    await t.call('/events', { method: 'POST', body: events });
    await t.call('/valuations', { method: 'POST', body: { asOf: '2026-02-20T00:00:00Z' } });
    const m = await t.call('/metrics');
    assert.ok(m.json.rulesEvaluated > 0);
    assert.ok(m.json.rulesPerEvent > 0);
    assert.ok(m.json.events > 0);
  } finally { await t.close(); }
});
