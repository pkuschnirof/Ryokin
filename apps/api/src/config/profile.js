// The instance profile. One instance per operator, the same code everywhere, and the vertical
// lives here as data.
//
// A profile says four things: which price list the instance rates against, what the unit of
// quantity is called, which attributes a partition aggregates by, and which period calendar it
// uses. Nothing in the engine branches on the vertical -- there is no `if (telecom)` anywhere --
// so adding a vertical is a JSON file and not a release.

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RyokinError } from '../errors.js';
import { SCOPE_ATTRIBUTES } from '../scope.js';

export const DEFINITIONS_ROOT = join(
  fileURLToPath(new URL('../../../../', import.meta.url)),
  'definitions',
);

/** The profile used when the instance declares none: generic, aggregates by product. */
export const EMBEDDED_PROFILE = Object.freeze({
  slug: 'generic',
  name: 'Generic (development)',
  priceList: 'generic-retail',
  unit: 'unit',
  aggregateBy: Object.freeze(['product']),
  periods: 'monthly',
});

export function validateProfile(p) {
  if (typeof p?.slug !== 'string' || !/^[a-z][a-z0-9_]*$/.test(p.slug)) {
    throw new RyokinError('E_PROFILE_SLUG_INVALID', 'Profile slug is not a lower snake_case name',
      `slug = ${JSON.stringify(p?.slug)}`,
      'Slugs are matched exactly by the loader, so they use underscores and no hyphens.');
  }
  if (typeof p.priceList !== 'string' || p.priceList === '') {
    throw new RyokinError('E_PROFILE_PRICELIST_MISSING', 'Profile names no price list',
      `profile ${p.slug}`, 'An instance rates against one named price list.');
  }
  if (!Array.isArray(p.aggregateBy) || p.aggregateBy.length === 0) {
    throw new RyokinError('E_PROFILE_AGGREGATE_MISSING', 'Profile declares no aggregation',
      `profile ${p.slug}`,
      'Partitions are subscriber x period x these attributes. Declaring none would put every '
      + 'product of a subscriber in one running aggregate, which is almost never what a tariff '
      + 'means.');
  }
  for (const a of p.aggregateBy) {
    if (!SCOPE_ATTRIBUTES.includes(a) || a === 'subscriber') {
      throw new RyokinError('E_PROFILE_AGGREGATE_UNKNOWN',
        'Profile aggregates by something that is not an event attribute',
        `profile ${p.slug} aggregates by ${JSON.stringify(a)}`,
        `Aggregate by one of: ${SCOPE_ATTRIBUTES.filter((x) => x !== 'subscriber').join(', ')}. `
        + 'Subscriber is always part of the partition and does not need declaring.');
    }
  }
  if (p.periods !== 'monthly') {
    throw new RyokinError('E_PROFILE_PERIODS_UNSUPPORTED', 'Only monthly periods are implemented',
      `profile ${p.slug} asks for ${JSON.stringify(p.periods)}`,
      'This distribution implements the monthly calendar only. Weekly and anniversary calendars '
      + 'are a known gap, not a design position.');
  }
  return Object.freeze({
    slug: p.slug,
    name: p.name ?? p.slug,
    priceList: p.priceList,
    unit: p.unit ?? 'unit',
    aggregateBy: Object.freeze([...p.aggregateBy]),
    periods: p.periods,
  });
}

/** Loads a profile by slug from definitions/profiles, or the embedded one when none is asked for. */
export function loadProfile(slug = process.env.RYOKIN_PROFILE ?? null) {
  if (!slug) return EMBEDDED_PROFILE;
  const path = join(DEFINITIONS_ROOT, 'profiles', `${slug}.json`);
  if (!existsSync(path)) {
    throw new RyokinError('E_PROFILE_NOT_FOUND', 'No such instance profile',
      `looked for ${path}`,
      'Profiles live in definitions/profiles/<slug>.json. Leave RYOKIN_PROFILE unset to use the '
      + 'embedded generic profile.');
  }
  return validateProfile(JSON.parse(readFileSync(path, 'utf8')));
}

/** Loads every price-list version document shipped for a price list, oldest recorded first. */
export function loadPriceListVersions(priceList) {
  const dir = join(DEFINITIONS_ROOT, 'pricelists', priceList);
  if (!existsSync(dir)) {
    throw new RyokinError('E_PRICELIST_DEFINITIONS_NOT_FOUND', 'No definitions for that price list',
      `looked for ${dir}`, 'Price-list versions live in definitions/pricelists/<name>/v<N>.json.');
  }
  const files = readdirSync(dir)
    .filter((f) => /^v\d+\.json$/.test(f))
    .sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)));
  return files.map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}
