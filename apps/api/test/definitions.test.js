import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFINITIONS_ROOT, loadProfile, loadPriceListVersions, validateProfile, EMBEDDED_PROFILE,
} from '../src/config/profile.js';
import { loadVersion, incompatibleWithProfile } from '../src/model/pricelist.js';
import { buildSystem } from '../src/engine/bootstrap.js';

const profileNames = () => readdirSync(join(DEFINITIONS_ROOT, 'profiles'))
  .filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));

test('every shipped profile is valid and names a price list that exists', () => {
  const names = profileNames();
  assert.ok(names.length >= 2, 'ship at least two verticals, or the claim of being agnostic is talk');
  for (const slug of names) {
    const p = loadProfile(slug);
    assert.equal(p.slug, slug, 'the file name and the slug inside must agree');
    const versions = loadPriceListVersions(p.priceList);
    assert.ok(versions.length >= 1, `${slug} names a price list with no versions`);
  }
});

test('every shipped price-list version loads, so no shipped list is ambiguous', () => {
  for (const slug of profileNames()) {
    const p = loadProfile(slug);
    for (const doc of loadPriceListVersions(p.priceList)) {
      assert.doesNotThrow(() => loadVersion(doc),
        `${p.priceList} v${doc.version} does not load`);
    }
  }
});

test('every shipped list is compatible with the profile that uses it', () => {
  // An allowance, cap or commitment scoped more finely than the partition would be ignored in
  // silence by the naive path, so a shipped combination that does that is a trap.
  for (const slug of profileNames()) {
    const p = loadProfile(slug);
    for (const doc of loadPriceListVersions(p.priceList)) {
      const bad = incompatibleWithProfile(loadVersion(doc), p);
      assert.deepEqual(bad, [], `${p.priceList} v${doc.version} vs profile ${slug}`);
    }
  }
});

test('recorded time ascends across the shipped versions of each list', () => {
  for (const slug of profileNames()) {
    const p = loadProfile(slug);
    const docs = loadPriceListVersions(p.priceList);
    for (let i = 1; i < docs.length; i += 1) {
      assert.ok(docs[i].recordedFrom > docs[i - 1].recordedFrom,
        `${p.priceList} v${docs[i].version} is not recorded after v${docs[i - 1].version}`);
    }
  }
});

test('every shipped version declares the negative-adjustment policy', () => {
  // The decision is credit note, and it is carried in the data so the project cannot default it by
  // omission when revaluation is built.
  for (const slug of profileNames()) {
    const p = loadProfile(slug);
    for (const doc of loadPriceListVersions(p.priceList)) {
      assert.equal(loadVersion(doc).negativeAdjustmentPolicy, 'credit_note',
        `${p.priceList} v${doc.version}`);
    }
  }
});

test('every shipped version can price every product the generator emits', () => {
  // A catch-all in its own layer is what guarantees this; without it an unpriced event throws,
  // which is right, but a shipped list should not be able to produce that.
  for (const slug of profileNames()) {
    const p = loadProfile(slug);
    for (const doc of loadPriceListVersions(p.priceList)) {
      const v = loadVersion(doc);
      const catchAll = v.rules.filter((r) => r.aspect === 'price' && Object.keys(r.scope).length === 0);
      assert.ok(catchAll.length >= 1, `${p.priceList} v${doc.version} has no catch-all price rule`);
    }
  }
});

test('the embedded profile works with no definitions directory at all', () => {
  const sys = buildSystem({ loadDefinitions: false });
  assert.equal(sys.profile.slug, EMBEDDED_PROFILE.slug);
  assert.equal(sys.store.names().length, 0);
});

test('a profile that aggregates by nothing is refused', () => {
  assert.throws(
    () => validateProfile({ slug: 'x', priceList: 'p', aggregateBy: [], periods: 'monthly' }),
    (e) => e.code === 'E_PROFILE_AGGREGATE_MISSING',
  );
});

test('a profile that aggregates by subscriber is refused, because it always does', () => {
  assert.throws(
    () => validateProfile({
      slug: 'x', priceList: 'p', aggregateBy: ['subscriber'], periods: 'monthly',
    }),
    (e) => e.code === 'E_PROFILE_AGGREGATE_UNKNOWN',
  );
});

test('a non-monthly calendar is refused as a known gap rather than ignored', () => {
  assert.throws(
    () => validateProfile({ slug: 'x', priceList: 'p', aggregateBy: ['product'], periods: 'weekly' }),
    (e) => e.code === 'E_PROFILE_PERIODS_UNSUPPORTED',
  );
});

test('no shipped definition carries a comment that contradicts its own numbers', () => {
  // The _why fields are documentation that travels with the data. They go stale silently, so this
  // asserts the one thing that can be checked mechanically: a rate quoted in prose has to appear
  // somewhere in the rules of that same file.
  for (const slug of profileNames()) {
    const p = loadProfile(slug);
    const dir = join(DEFINITIONS_ROOT, 'pricelists', p.priceList);
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const raw = readFileSync(join(dir, f), 'utf8');
      const quoted = [...raw.matchAll(/should always have been (0\.\d+)/g)].map((m) => m[1]);
      for (const q of quoted) {
        assert.ok(raw.includes(`"rate": "${q}"`),
          `${p.priceList}/${f} quotes rate ${q} in prose but no rule uses it`);
      }
    }
  }
});
