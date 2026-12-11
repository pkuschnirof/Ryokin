// A price list is not a table. It is a set of LAYERED rules, each with its own validity window,
// restated in full by every version, and every version stamped with the instant we learned it.
//
// Layers compose rather than override wholesale: a base rate, a subscriber-specific rate, a
// campaign, a free allowance, a monthly cap, a minimum commitment. Each layer carries a declared
// precedence, and within one ASPECT -- the price itself, the allowance, the cap, the commitment --
// the highest precedence that matches an event wins.
//
// The important thing this module does is REFUSE to load an ambiguous list. Two rules of the same
// aspect, at the same precedence, whose scopes can reach the same event and whose validity windows
// overlap, are a conflict. There is no sensible way to pick between them, so the engine does not
// pick: it rejects the version. That is the difference between a tie resolved by the order of an
// array -- which works by accident and breaks the day the array is built differently -- and a tie
// that cannot exist.

import { RyokinError } from '../errors.js';
import { interval, overlaps, assertInstant } from '../time.js';
import { assertScope, intersects, scopeKey, specificity } from '../scope.js';
import { assertRate, assertMinor, rateFromDecimalString } from '../money.js';

/** The four aspects of a charge. Rules of different aspects compose; of the same aspect, compete. */
export const ASPECTS = Object.freeze(['price', 'allowance', 'cap', 'commitment']);

const KIND_ASPECT = Object.freeze({
  flat: 'price',
  graduated: 'price',
  allowance: 'allowance',
  cap: 'cap',
  commitment: 'commitment',
});

export const RULE_KINDS = Object.freeze(Object.keys(KIND_ASPECT));

export function aspectOf(kind) {
  const a = KIND_ASPECT[kind];
  if (!a) {
    throw new RyokinError('E_RULE_KIND_UNKNOWN', 'Rule kind is not one this engine knows',
      `kind = ${JSON.stringify(kind)}`, `Known kinds: ${RULE_KINDS.join(', ')}.`);
  }
  return a;
}

function rate(v, what) {
  return typeof v === 'string' ? rateFromDecimalString(v) : assertRate(v, what);
}

function compileRule(raw, layersByName, index) {
  const where = `rules[${index}]`;
  if (typeof raw?.id !== 'string' || raw.id === '') {
    throw new RyokinError('E_RULE_ID_MISSING', 'Rule has no id',
      `${where} has no id`,
      'Every rule needs a stable id: it travels onto every charge it produces, and without it '
      + 'there is no way to explain afterwards why an event was priced the way it was.');
  }
  const layer = layersByName.get(raw.layer);
  if (!layer) {
    throw new RyokinError('E_RULE_LAYER_UNKNOWN', 'Rule names a layer the version does not declare',
      `${where} (${raw.id}) is in layer ${JSON.stringify(raw.layer)}`,
      'Declare every layer in the version header with its precedence.');
  }
  const kind = raw.kind;
  const aspect = aspectOf(kind);
  const scope = assertScope(raw.scope ?? {}, `${where}.scope`);
  const valid = interval(raw.valid?.from ?? null, raw.valid?.to ?? null);

  const out = {
    id: raw.id,
    layer: layer.name,
    precedence: layer.precedence,
    kind,
    aspect,
    scope,
    scopeKey: scopeKey(scope),
    specificity: specificity(scope),
    valid,
    unit: raw.unit ?? null,
  };

  if (kind === 'flat') {
    out.nanoPerUnit = rate(raw.rate, `${where}.rate`);
  } else if (kind === 'graduated') {
    if (!Array.isArray(raw.tiers) || raw.tiers.length === 0) {
      throw new RyokinError('E_TIERS_MISSING', 'Graduated rule has no tiers',
        `${where} (${raw.id})`, 'Give at least one tier; the last one must have upTo = null.');
    }
    let prev = 0;
    out.tiers = raw.tiers.map((t, i) => {
      const last = i === raw.tiers.length - 1;
      const upTo = t.upTo ?? null;
      if (last && upTo !== null) {
        throw new RyokinError('E_TIERS_UNBOUNDED_MISSING', 'The last tier must be unbounded',
          `${where} (${raw.id}) last tier has upTo = ${String(upTo)}`,
          'Set upTo = null on the last tier so every quantity is priced.');
      }
      if (!last) {
        if (!Number.isSafeInteger(upTo) || upTo <= prev) {
          throw new RyokinError('E_TIERS_NOT_ASCENDING', 'Tier bounds are not strictly ascending',
            `${where} (${raw.id}) tier ${i} upTo = ${String(upTo)}, previous bound ${prev}`,
            'Tier bounds are cumulative quantities and must strictly increase.');
        }
        prev = upTo;
      }
      return { upTo, nanoPerUnit: rate(t.rate, `${where}.tiers[${i}].rate`) };
    });
  } else if (kind === 'allowance') {
    if (!Number.isSafeInteger(raw.freeUnits) || raw.freeUnits < 0) {
      throw new RyokinError('E_ALLOWANCE_INVALID', 'Allowance is not a non-negative integer',
        `${where} (${raw.id}) freeUnits = ${String(raw.freeUnits)}`,
        'An allowance is a whole number of units granted before anything is charged.');
    }
    out.freeUnits = raw.freeUnits;
  } else if (kind === 'cap') {
    out.maxAmountMinor = assertMinor(raw.maxAmountMinor, `${where}.maxAmountMinor`);
  } else if (kind === 'commitment') {
    out.minAmountMinor = assertMinor(raw.minAmountMinor, `${where}.minAmountMinor`);
  }

  return Object.freeze(out);
}

/**
 * Compiles one price-list version document and refuses it if it is ambiguous.
 *
 * "Compiles" is generous: this walks the rules, validates them and sorts them. It builds no index
 * over event attributes and none over the two time axes, which is exactly why the naive resolver
 * has to scan. Building those two indexes is the project.
 */
export function loadVersion(doc) {
  if (typeof doc?.priceList !== 'string' || doc.priceList === '') {
    throw new RyokinError('E_PRICELIST_NAME_MISSING', 'Version does not name its price list',
      'priceList is missing', 'Every version belongs to a named price list.');
  }
  if (!Number.isSafeInteger(doc.version) || doc.version < 1) {
    throw new RyokinError('E_VERSION_INVALID', 'Version number is not a positive integer',
      `version = ${String(doc.version)}`, 'Versions are numbered from 1 and never reused.');
  }
  assertInstant(doc.recordedFrom, 'recordedFrom');

  const layers = Array.isArray(doc.layers) ? doc.layers : [];
  if (layers.length === 0) {
    throw new RyokinError('E_LAYERS_MISSING', 'Version declares no layers',
      'layers is empty', 'Declare the layers and their precedence in the version header.');
  }
  const layersByName = new Map();
  const seenPrecedence = new Map();
  for (const l of layers) {
    if (typeof l?.name !== 'string' || !Number.isSafeInteger(l?.precedence)) {
      throw new RyokinError('E_LAYER_INVALID', 'Layer is not {name, precedence}',
        JSON.stringify(l), 'A layer has a name and an integer precedence; higher wins.');
    }
    if (layersByName.has(l.name)) {
      throw new RyokinError('E_LAYER_DUPLICATE', 'Two layers share a name',
        `layer ${JSON.stringify(l.name)} is declared twice`, 'Layer names are unique in a version.');
    }
    if (seenPrecedence.has(l.precedence)) {
      throw new RyokinError('E_LAYER_PRECEDENCE_DUPLICATE',
        'Two layers share a precedence',
        `${JSON.stringify(l.name)} and ${JSON.stringify(seenPrecedence.get(l.precedence))} `
        + `are both at precedence ${l.precedence}`,
        'Precedence has to be a total order over layers, so no two layers may share a level.');
    }
    seenPrecedence.set(l.precedence, l.name);
    layersByName.set(l.name, { name: l.name, precedence: l.precedence });
  }

  const rawRules = Array.isArray(doc.rules) ? doc.rules : [];
  const rules = rawRules.map((r, i) => compileRule(r, layersByName, i));

  const ids = new Set();
  for (const r of rules) {
    if (ids.has(r.id)) {
      throw new RyokinError('E_RULE_ID_DUPLICATE', 'Two rules share an id',
        `rule id ${JSON.stringify(r.id)} appears twice`,
        'Rule ids travel onto charges, so they have to be unique within a version.');
    }
    ids.add(r.id);
  }

  const conflicts = findConflicts(rules);
  if (conflicts.length > 0) {
    const c = conflicts[0];
    throw new RyokinError(
      'E_RULE_CONFLICT',
      'Two rules of the same aspect are ambiguous at the same precedence',
      `${c.a} and ${c.b} are both ${c.aspect} rules at precedence ${c.precedence}, their scopes `
      + `can reach the same event (${c.scopeA} / ${c.scopeB}) and their validity windows overlap`
      + (conflicts.length > 1 ? ` (+${conflicts.length - 1} more conflicts)` : ''),
      'Separate them by scope, by validity window, or by putting one in a layer of its own. '
      + 'The engine will not break this tie for you: a tie resolved by load order is a tie that '
      + 'changes the day the list is built differently.',
    );
  }

  // Deterministic order: precedence first, then id. Nothing on the rating path may depend on the
  // order the rules happened to be written in.
  const sorted = [...rules].sort((a, b) =>
    a.precedence !== b.precedence ? b.precedence - a.precedence : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return Object.freeze({
    priceList: doc.priceList,
    version: doc.version,
    recordedFrom: doc.recordedFrom,
    currency: doc.currency ?? 'XXX',
    minorDecimals: Number.isSafeInteger(doc.minorDecimals) ? doc.minorDecimals : 2,
    // Declared policy for what to do when a revaluation produces a negative adjustment against a
    // period that was already invoiced. Decided before any code could choose by omission; see
    // docs/DECISIONS.md. The engine does not act on it yet -- revaluation is not implemented here --
    // but it is part of the vocabulary so the project cannot quietly default it.
    negativeAdjustmentPolicy: doc.negativeAdjustmentPolicy ?? 'credit_note',
    layers: Object.freeze([...layersByName.values()]),
    rules: Object.freeze(sorted),
  });
}

/** Every pair of same-aspect, same-precedence rules whose scope and validity both overlap. */
export function findConflicts(rules) {
  const out = [];
  const byBucket = new Map();
  for (const r of rules) {
    const k = `${r.aspect}#${r.precedence}`;
    if (!byBucket.has(k)) byBucket.set(k, []);
    byBucket.get(k).push(r);
  }
  for (const [, bucket] of byBucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      for (let j = i + 1; j < bucket.length; j += 1) {
        const a = bucket[i];
        const b = bucket[j];
        if (intersects(a.scope, b.scope) && overlaps(a.valid, b.valid)) {
          out.push({
            aspect: a.aspect,
            precedence: a.precedence,
            a: a.id,
            b: b.id,
            scopeA: a.scopeKey,
            scopeB: b.scopeKey,
          });
        }
      }
    }
  }
  return out.sort((x, y) => (x.a + x.b < y.a + y.b ? -1 : 1));
}

/**
 * Rules of the partition-level aspects -- allowance, cap, commitment -- that are scoped more
 * finely than the profile's partitions.
 *
 * Such a rule can never be resolved honestly: the partition spans several values of the attribute
 * it constrains, so applying it would mean picking whichever event happened to come first, and the
 * valuation would depend on arrival order. Worse, the naive path would simply never match it and
 * the rule would be ignored in silence, which is how a cap that somebody negotiated quietly stops
 * existing. So it is a configuration error, raised once per run rather than per partition.
 */
export function incompatibleWithProfile(version, profile) {
  const allowed = new Set(['subscriber', ...profile.aggregateBy]);
  const out = [];
  for (const r of version.rules) {
    if (r.aspect === 'price') continue;
    for (const k of Object.keys(r.scope)) {
      if (!allowed.has(k)) out.push({ ruleId: r.id, aspect: r.aspect, attribute: k });
    }
  }
  return out;
}
