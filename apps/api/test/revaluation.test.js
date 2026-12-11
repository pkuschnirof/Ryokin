import { test } from 'node:test';
import assert from 'node:assert/strict';
import { revalue, selectAffectedPartitions, REVALUATION_NOT_IMPLEMENTED } from '../src/rating/revaluation.js';
import { system, version, graduated, event } from './_fixture.js';

const TIERS = [{ upTo: 1000, rate: '0.01' }, { upTo: null, rate: '0.005' }];

// These tests pin down the GAP. They are the specification of what the project has to build, and
// they are expected to be rewritten -- not deleted -- when it is built: the codes go away, the
// behaviour they describe replaces them.

test('retroactive revaluation throws, and says what is missing and why', () => {
  assert.throws(revalue, (e) => {
    assert.equal(e.code, REVALUATION_NOT_IMPLEMENTED);
    assert.equal(e.status, 501);
    // The four fields are the contract: a caller never has to read a stack trace.
    assert.ok(e.what && e.why && e.fix);
    return true;
  });
});

test('partition selection throws, and explains that a scope is a predicate and not a key', () => {
  assert.throws(selectAffectedPartitions, (e) => {
    assert.equal(e.code, 'E_PARTITION_SELECTION_NOT_IMPLEMENTED');
    assert.match(e.why, /predicate/);
    return true;
  });
});

test('re-rating a partition that already has charges is refused, not silently overwritten', () => {
  // The cheap wrong thing would be to value it again and replace the charges. That would make the
  // invoice and the ledger disagree with no record of when or why, so the engine refuses and names
  // the hard core as the reason.
  const sys = system({ versions: [version({ rules: [graduated('g', TIERS)] })] });
  const ev = [event({ quantity: 1500 })];
  const opts = { asOf: '2026-02-01T00:00:00Z', emittedAt: '2026-03-01T00:00:00Z', ledger: sys.ledger };

  sys.rater.rate(ev, opts);
  assert.throws(() => sys.rater.rate(ev, opts), (e) => {
    assert.equal(e.code, 'E_PARTITION_ALREADY_CHARGED');
    assert.match(e.fix, /hard core/);
    return true;
  });
});

test('the only correction available today is to re-value everything, which is the ceiling', () => {
  // Valuation itself is fine at any asOf -- it is a pure function. What does not exist is applying
  // the difference. So the gap is not "cannot compute", it is "cannot emit".
  const sys = system({
    versions: [
      version({ v: 1, recordedFrom: '2026-01-01T00:00:00Z', rules: [graduated('g', TIERS)] }),
      version({
        v: 2,
        recordedFrom: '2026-04-15T00:00:00Z',
        rules: [graduated('g2', [{ upTo: 1000, rate: '0.01' }, { upTo: null, rate: '0.004' }],
          { valid: { from: '2026-01-01T00:00:00Z', to: null } })],
      }),
    ],
  });
  const ev = [event({ quantity: 1500 })];

  const owed = sys.rater.value(ev, { asOf: '2026-05-01T00:00:00Z' })[0].totalMinor;
  sys.rater.rate(ev, {
    asOf: '2026-02-01T00:00:00Z', emittedAt: '2026-03-01T00:00:00Z', ledger: sys.ledger,
  });
  const emitted = sys.ledger.emittedTotal(sys.ledger.partitionKeys()[0]);

  assert.equal(emitted, 13);
  assert.equal(owed, 12);
  assert.equal(sys.ledger.adjustments.length, 0, 'nothing reconciles the difference here');
});
