// The corpus is a GENERATOR, not a dump.
//
// The volume target is a hundred and twenty million events, which is forty-odd gigabytes as a
// file and unreviewable as a commit. So the corpus is this file plus a seed: the same seed
// produces the same events, byte for byte, on any machine, and anyone can reproduce a measurement
// without downloading anything. Committing a generator also means the corpus is readable -- you
// can see what it contains, which you cannot do with a dump.
//
// It generates the ugly cases on purpose, because a corpus where everything arrives in order and
// no period hits a cap will pass on the first day and will have proved nothing:
//
//   - events that arrive out of order within a period
//   - events that arrive DAYS after they happened, into a period that would already be rated
//   - periods that cross a tier boundary, and periods that hit a cap
//   - subscribers who do not reach their commitment
//   - subscribers who change product mid-period
//
// The pseudo-random source is a 32-bit xorshift written out here rather than taken from a
// library, so the stream cannot change under us when a dependency is upgraded.

/** Deterministic 32-bit PRNG. Same seed, same stream, forever. */
export function rng(seed) {
  let s = seed >>> 0;
  if (s === 0) s = 0x9e3779b9;
  return function next() {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 0x100000000;
  };
}

const PRODUCTS = ['data', 'voice', 'message'];
const REGIONS = ['north', 'south'];
const SEGMENTS = ['retail', 'business'];

function pick(r, xs) {
  return xs[Math.floor(r() * xs.length)];
}

function iso(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Generates events for one period.
 *
 * @param {object} opts
 * @param {string} opts.periodId        "2026-02"
 * @param {number} opts.subscribers     how many subscribers
 * @param {number} opts.eventsPerSub    mean events per subscriber (Poisson-ish, deterministic)
 * @param {number} opts.seed            the seed; the same seed gives the same events
 * @param {number} [opts.lateFraction]  share of events that arrive days late (default 0.03)
 * @param {number} [opts.heavyFraction] share of subscribers with 20x usage (crosses tiers/caps)
 */
export function generatePeriod({
  periodId, subscribers, eventsPerSub, seed,
  lateFraction = 0.03, heavyFraction = 0.05,
}) {
  const r = rng(seed);
  const start = Date.parse(`${periodId}-01T00:00:00Z`);
  const y = Number(periodId.slice(0, 4));
  const m = Number(periodId.slice(5, 7));
  const nextStart = Date.parse(
    `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01T00:00:00Z`,
  );
  const span = nextStart - start;

  const out = [];
  for (let s = 0; s < subscribers; s += 1) {
    const subscriber = `sub-${String(s).padStart(8, '0')}`;
    const region = pick(r, REGIONS);
    const segment = pick(r, SEGMENTS);
    const heavy = r() < heavyFraction;
    // Deterministic count around the mean, never zero for a heavy subscriber.
    const n = Math.max(heavy ? 4 : 1, Math.round(eventsPerSub * (0.4 + 1.2 * r())));
    // Some subscribers switch product halfway through the period.
    const switches = r() < 0.1;
    const firstProduct = pick(r, PRODUCTS);
    const secondProduct = pick(r, PRODUCTS);

    for (let i = 0; i < n; i += 1) {
      const at = start + Math.floor(r() * span);
      const late = r() < lateFraction;
      const product = switches && at - start > span / 2 ? secondProduct : firstProduct;
      // 500 MB for a data session, a minute for a call, one message. Chosen so a normal month of
      // consumption CROSSES the first tier boundary of the shipped price list: a corpus whose
      // partitions never leave the first tier would never exercise tiered allocation at all.
      const base = product === 'data' ? 500_000_000 : product === 'voice' ? 60 : 1;
      const quantity = Math.max(1, Math.round(base * (0.2 + 2.6 * r()) * (heavy ? 20 : 1)));
      out.push({
        // The id has to be stable across re-ingestion: it is the canonical-order tie-break.
        id: `${periodId}-${subscriber}-${String(i).padStart(5, '0')}`,
        subscriber,
        eventTime: iso(at),
        // A late event is received days after it happened, which is what puts it in the middle of
        // a period that may already be valued.
        recordedAt: iso(at + (late ? (1 + Math.floor(r() * 5)) * 86_400_000 : Math.floor(r() * 60_000))),
        product,
        eventType: product === 'voice' ? 'call' : product === 'message' ? 'sms' : 'session',
        region,
        segment,
        direction: r() < 0.8 ? 'out' : 'in',
        quantity,
        unit: product === 'data' ? 'byte' : product === 'voice' ? 'second' : 'message',
      });
    }
  }
  // Emitted in ARRIVAL order, deliberately not in event order: anything downstream that depends on
  // receiving them sorted is a bug the corpus should expose.
  out.sort((a, b) => (a.recordedAt < b.recordedAt ? -1 : a.recordedAt > b.recordedAt ? 1 : 0));
  return out;
}

/** Generates several consecutive monthly periods. */
export function generateWindow({ fromPeriod, periods, subscribers, eventsPerSub, seed, ...rest }) {
  const out = [];
  let y = Number(fromPeriod.slice(0, 4));
  let m = Number(fromPeriod.slice(5, 7));
  for (let i = 0; i < periods; i += 1) {
    const periodId = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    out.push(...generatePeriod({
      periodId, subscribers, eventsPerSub, seed: (seed + i * 7919) >>> 0, ...rest,
    }));
    m += 1;
    if (m === 13) { m = 1; y += 1; }
  }
  return out;
}
