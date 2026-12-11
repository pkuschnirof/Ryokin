// The HTTP surface. node:http and nothing else -- the engine has no runtime dependencies and the
// edge does not get to be the exception.
//
// Every failure comes back as the same four fields the engine raises internally: code, what, why,
// fix. A caller never has to read a stack trace to know what to do, and the console renders those
// four fields directly.

import { createServer as createHttpServer } from 'node:http';
import { RyokinError } from '../errors.js';
import { normalizeEvent, arrivedLate } from '../model/events.js';
import { revalue } from '../rating/revaluation.js';
import { findConflicts } from '../model/pricelist.js';

function send(res, status, body) {
  const payload = JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    // The console is served from a different port in development.
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(payload);
}

function fail(res, err) {
  if (err instanceof RyokinError) return send(res, err.status, err.toJSON());
  return send(res, 500, {
    error: {
      code: 'E_UNEXPECTED',
      what: 'The engine raised something it does not describe',
      why: String(err && err.message ? err.message : err),
      fix: 'This is a bug. The engine is supposed to raise RyokinError with a code everywhere.',
    },
  });
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 32 * 1024 * 1024) {
      throw new RyokinError('E_BODY_TOO_LARGE', 'Request body is larger than 32 MB',
        `received ${size} bytes`, 'Ingest events in batches.', 413);
    }
    chunks.push(c);
  }
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (e) {
    throw new RyokinError('E_BODY_NOT_JSON', 'Request body is not JSON',
      String(e.message), 'Send a JSON body with content-type application/json.');
  }
}

export function createServer(system) {
  const routes = [];
  const on = (method, pattern, handler) => {
    const names = [];
    const rx = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_m, n) => {
      names.push(n);
      return '([^/]+)';
    }) + '$');
    routes.push({ method, rx, names, handler });
  };

  // ---- the instance ------------------------------------------------------------------
  on('GET', '/api/status', () => ({
    ok: true,
    profile: system.profile.slug,
    priceList: system.profile.priceList,
    events: system.events.size,
    charges: system.ledger.charges.length,
    adjustments: system.ledger.adjustments.length,
    // Stated up front rather than discovered by calling it.
    implemented: {
      rating: true,
      bitemporalResolution: 'by scanning versions',
      retroactiveRevaluation: false,
      partitionSelection: false,
    },
  }));

  on('GET', '/api/profile', () => system.profile);

  on('GET', '/api/metrics', () => system.metrics.snapshot());

  // ---- price lists ------------------------------------------------------------------
  on('GET', '/api/pricelists', () => system.store.names().map((name) => {
    const vs = system.store.allVersions(name);
    return {
      name,
      versions: vs.length,
      recorded: vs.map((v) => ({ version: v.version, recordedFrom: v.recordedFrom })),
      currency: vs[0]?.currency ?? null,
      negativeAdjustmentPolicy: vs[vs.length - 1]?.negativeAdjustmentPolicy ?? null,
    };
  }));

  on('GET', '/api/pricelists/:name/versions', ({ params }) =>
    system.store.allVersions(params.name).map((v) => ({
      version: v.version,
      recordedFrom: v.recordedFrom,
      currency: v.currency,
      minorDecimals: v.minorDecimals,
      negativeAdjustmentPolicy: v.negativeAdjustmentPolicy,
      layers: v.layers,
      rules: v.rules.map((r) => ({
        id: r.id, layer: r.layer, precedence: r.precedence, kind: r.kind, aspect: r.aspect,
        scope: r.scope, valid: r.valid,
      })),
    })));

  on('POST', '/api/pricelists', ({ body }) => {
    const v = system.store.load(body);
    return {
      loaded: { priceList: v.priceList, version: v.version, recordedFrom: v.recordedFrom },
      rules: v.rules.length,
      // Loading a version is also the moment ambiguity is caught, so say so even on success.
      conflicts: findConflicts(v.rules).length,
    };
  });

  // ---- events -----------------------------------------------------------------------
  on('POST', '/api/events', ({ body }) => {
    const list = Array.isArray(body) ? body : [body];
    let appended = 0;
    let duplicates = 0;
    let late = 0;
    for (const raw of list) {
      const ev = normalizeEvent(raw);
      const r = system.events.append(ev);
      if (r.appended) appended += 1; else duplicates += 1;
      if (arrivedLate(ev, { graceSeconds: 3600 })) late += 1;
    }
    return { received: list.length, appended, duplicates, arrivedLate: late };
  });

  on('GET', '/api/events', ({ query }) => {
    const all = query.subscriber
      ? system.events.forSubscriber(query.subscriber)
      : system.events.all();
    const limit = Math.min(Number(query.limit ?? 100), 1000);
    return { total: all.length, events: all.slice(0, limit) };
  });

  // ---- valuation and rating ---------------------------------------------------------
  on('POST', '/api/valuations', ({ body }) => {
    const asOf = body?.asOf;
    const valuations = system.rater.value(system.events.all(), { asOf });
    return {
      asOf,
      partitions: valuations.length,
      totalMinor: valuations.reduce((a, v) => a + v.totalMinor, 0),
      valuations,
    };
  });

  on('POST', '/api/rating-runs', ({ body }) => {
    const { asOf, emittedAt } = body ?? {};
    const out = system.rater.rate(system.events.all(), {
      asOf, emittedAt, ledger: system.ledger,
    });
    return {
      asOf,
      emittedAt,
      partitions: out.valuations.length,
      charges: out.charges.length,
      totalMinor: out.charges.reduce((a, c) => a + c.amountMinor, 0),
    };
  });

  // ---- partitions and the invariant -------------------------------------------------
  on('GET', '/api/partitions', () => ({
    partitions: system.ledger.partitionKeys().map((key) => ({
      partitionKey: key,
      charges: system.ledger.chargesFor(key).length,
      adjustments: system.ledger.adjustmentsFor(key).length,
      emittedMinor: system.ledger.emittedTotal(key),
    })),
  }));

  on('GET', '/api/partitions/:key', ({ params }) => {
    const key = decodeURIComponent(params.key);
    return {
      partitionKey: key,
      charges: system.ledger.chargesFor(key),
      adjustments: system.ledger.adjustmentsFor(key),
      emittedMinor: system.ledger.emittedTotal(key),
    };
  });

  on('POST', '/api/invariant', ({ body }) => {
    // sum(charges) + sum(adjustments) == valuation, for every partition that has emitted money.
    const valuations = system.rater.value(system.events.all(), { asOf: body?.asOf });
    const byKey = new Map(valuations.map((v) => [v.partitionKey, v.totalMinor]));
    return { asOf: body?.asOf, ...system.ledger.checkAll(byKey) };
  });

  // ---- the hard core, which is not here ---------------------------------------------
  on('POST', '/api/revaluations', () => {
    // Throws NotImplementedHere, which the error handler turns into a 501 carrying the reason.
    // The route exists so the gap is part of the published surface instead of a 404 that looks
    // like a typo.
    revalue();
  });

  const server = createHttpServer((req, res) => {
    if (req.method === 'OPTIONS') return send(res, 204, {});
    const url = new URL(req.url, 'http://localhost');
    const query = Object.fromEntries(url.searchParams);

    const route = routes.find((r) => r.method === req.method && r.rx.test(url.pathname));
    if (!route) {
      return send(res, 404, {
        error: {
          code: 'E_NO_ROUTE', what: 'No such route',
          why: `${req.method} ${url.pathname}`,
          fix: 'See GET /api/status for what this instance implements.',
        },
      });
    }

    const m = route.rx.exec(url.pathname);
    const params = {};
    route.names.forEach((n, i) => { params[n] = m[i + 1]; });

    (async () => {
      try {
        const body = req.method === 'POST' ? await readJson(req) : null;
        const out = await route.handler({ params, query, body, req });
        send(res, 200, out ?? { ok: true });
      } catch (e) {
        fail(res, e);
      }
    })();
  });

  return server;
}
