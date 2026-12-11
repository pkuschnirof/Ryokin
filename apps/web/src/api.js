// The only place the console talks to the engine. Every call comes back as {ok, data} or
// {ok:false, error:{code,what,why,fix}} -- the same four fields the engine raises internally, so a
// screen never has to guess what to show when something fails.

const BASE = import.meta.env?.VITE_RYOKIN_API ?? 'http://127.0.0.1:4100/api';

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'E_ENGINE_UNREACHABLE',
        what: 'The engine did not answer',
        why: String(e.message ?? e),
        fix: `Start it with npm run serve. The console is pointed at ${BASE}.`,
      },
    };
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: payload?.error ?? {
        code: 'E_UNREADABLE', what: 'The engine answered something unreadable',
        why: `status ${res.status}`, fix: 'Check the engine log.',
      },
    };
  }
  return { ok: true, data: payload };
}

export const api = {
  status: () => call('/status'),
  profile: () => call('/profile'),
  metrics: () => call('/metrics'),
  priceLists: () => call('/pricelists'),
  versions: (name) => call(`/pricelists/${encodeURIComponent(name)}/versions`),
  events: (params = '') => call(`/events${params}`),
  ingest: (events) => call('/events', { method: 'POST', body: events }),
  value: (asOf) => call('/valuations', { method: 'POST', body: { asOf } }),
  rate: (asOf, emittedAt) => call('/rating-runs', { method: 'POST', body: { asOf, emittedAt } }),
  partitions: () => call('/partitions'),
  partition: (key) => call(`/partitions/${encodeURIComponent(key)}`),
  invariant: (asOf) => call('/invariant', { method: 'POST', body: { asOf } }),
  revalue: (asOf) => call('/revaluations', { method: 'POST', body: { asOf } }),
};

export { BASE };
