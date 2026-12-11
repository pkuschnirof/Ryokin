// A rule's scope says which events it applies to. It is a conjunction of equality constraints
// over event attributes; an attribute the scope does not mention is a wildcard.
//
//   { product: 'data', region: 'north' }   applies to data events in the north, any segment
//   {}                                     applies to everything
//
// Two things happen here and they are not the same operation:
//
//   MATCHING asks whether a concrete event falls in a scope. That is cheap and runs on the hot
//   path, once per candidate rule per event.
//
//   INTERSECTION asks whether two scopes can ever apply to the same event, without having an
//   event in hand. That one runs at load time, to find rules that conflict, and it is also the
//   operation the project's partition selector will need in reverse: given a scope that changed
//   between two price-list versions, which partitions does it reach? A scope is a predicate and
//   not a key, so answering that is an inverted-index problem rather than a lookup, and it is
//   half the work of the hard core.

import { RyokinError } from './errors.js';

/** The attributes a scope may constrain. Anything else is rejected, so typos cannot pass. */
export const SCOPE_ATTRIBUTES = Object.freeze([
  'product',
  'eventType',
  'region',
  'segment',
  'subscriber',
  'direction',
]);

export function assertScope(scope, what = 'scope') {
  if (scope === null || typeof scope !== 'object' || Array.isArray(scope)) {
    throw new RyokinError('E_SCOPE_INVALID', 'Scope is not an object',
      `${what} = ${JSON.stringify(scope)}`, 'A scope is an object of attribute equality constraints.');
  }
  for (const k of Object.keys(scope)) {
    if (!SCOPE_ATTRIBUTES.includes(k)) {
      throw new RyokinError('E_SCOPE_ATTRIBUTE_UNKNOWN', 'Scope constrains an unknown attribute',
        `${what} mentions ${JSON.stringify(k)}`,
        `Known attributes: ${SCOPE_ATTRIBUTES.join(', ')}.`);
    }
    const v = scope[k];
    if (typeof v !== 'string' || v === '') {
      throw new RyokinError('E_SCOPE_VALUE_INVALID', 'Scope constraint is not a non-empty string',
        `${what}.${k} = ${JSON.stringify(v)}`, 'Scope values are exact strings.');
    }
  }
  return scope;
}

/** True when a concrete event falls inside a scope. */
export function matches(scope, event) {
  for (const k of Object.keys(scope)) {
    if (event[k] !== scope[k]) return false;
  }
  return true;
}

/**
 * True when two scopes can ever apply to the same event: they agree on every attribute both
 * constrain. Disagreeing on any shared attribute makes them disjoint.
 */
export function intersects(a, b) {
  for (const k of Object.keys(a)) {
    if (k in b && a[k] !== b[k]) return false;
  }
  return true;
}

/** How constrained a scope is. Used for reporting, never to break a precedence tie. */
export function specificity(scope) {
  return Object.keys(scope).length;
}

/** A stable string for a scope, independent of key insertion order. */
export function scopeKey(scope) {
  const keys = Object.keys(scope).sort();
  return keys.length === 0 ? '*' : keys.map((k) => `${k}=${scope[k]}`).join('&');
}
