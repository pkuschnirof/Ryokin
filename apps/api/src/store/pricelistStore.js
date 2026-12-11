// The price-list store, as this distribution implements it: every version is kept as its own
// document and every question is answered by scanning.
//
// Resolving "what price applied to this event, according to what we knew at instant T" costs a
// scan of the versions to find the one in force at T, and then a scan of ALL of that version's
// rules to find the ones whose scope matches and whose validity window contains the event. With
// 50,000 rules in the catalogue that is 50,000 comparisons per event per aspect, which is the
// reason the volume target in the programme is unreachable from here.
//
// It is also correct, and simple enough to believe, which is why it is the oracle. The project
// replaces it with two compiled indexes -- one over event attributes, one over the two time axes --
// and the compiled engine has to agree with this file to the cent.

import { RyokinError } from '../errors.js';
import { loadVersion, ASPECTS } from '../model/pricelist.js';
import { contains } from '../time.js';
import { matches } from '../scope.js';

export class PriceListStore {
  constructor({ metrics = null } = {}) {
    /** @type {Map<string, Array<object>>} price list name -> versions, ascending by recordedFrom */
    this.versions = new Map();
    this.metrics = metrics;
  }

  /** Loads one version document. Throws if it is ambiguous; nothing is stored in that case. */
  load(doc) {
    const v = loadVersion(doc);
    const list = this.versions.get(v.priceList) ?? [];

    const clash = list.find((x) => x.version === v.version);
    if (clash) {
      throw new RyokinError('E_VERSION_EXISTS', 'That version of the price list is already loaded',
        `${v.priceList} version ${v.version} was recorded at ${clash.recordedFrom}`,
        'Versions are immutable once recorded. Load a new version number instead.');
    }
    const later = list.find((x) => x.recordedFrom >= v.recordedFrom);
    if (later) {
      throw new RyokinError('E_VERSION_OUT_OF_ORDER',
        'A version is already recorded at or after this one',
        `${v.priceList} version ${later.version} is recorded at ${later.recordedFrom}, `
        + `this one claims ${v.recordedFrom}`,
        'Recorded time only moves forward. Rewriting when we learned something would destroy the '
        + 'ability to re-value the past under the view we actually held.');
    }

    list.push(v);
    list.sort((a, b) => (a.recordedFrom < b.recordedFrom ? -1 : 1));
    this.versions.set(v.priceList, list);
    return v;
  }

  names() {
    return [...this.versions.keys()].sort();
  }

  allVersions(priceList) {
    return this.versions.get(priceList) ?? [];
  }

  /**
   * The version of a price list as known at `asOf`: the latest one recorded at or before it.
   * Scans; an index over recorded time is part of the project.
   */
  versionAsOf(priceList, asOf) {
    const list = this.versions.get(priceList);
    if (!list || list.length === 0) {
      throw new RyokinError('E_PRICELIST_UNKNOWN', 'No such price list is loaded',
        `price list ${JSON.stringify(priceList)}`,
        `Loaded price lists: ${this.names().join(', ') || '(none)'}.`);
    }
    let found = null;
    for (const v of list) {
      if (v.recordedFrom <= asOf) found = v;
      else break;
    }
    if (!found) {
      throw new RyokinError('E_PRICELIST_NOT_YET_KNOWN',
        'Nothing was known about that price list at that instant',
        `the earliest version of ${priceList} was recorded at ${list[0].recordedFrom}, asOf is ${asOf}`,
        'Rate with an asOf at or after the first version, or load the earlier version.');
    }
    return found;
  }

  /**
   * Every rule of `aspect` that reaches `event` at `event.eventTime`, under the view held at
   * `asOf`, highest precedence first.
   *
   * Counts the rules it looked at. The count is a metric and not a debug line on purpose: cost
   * per event is the thing this project is about, and wall-clock time hides a list that is being
   * walked while a counter cannot.
   */
  candidates(priceList, aspect, event, asOf) {
    if (!ASPECTS.includes(aspect)) {
      throw new RyokinError('E_ASPECT_UNKNOWN', 'No such aspect',
        `aspect = ${JSON.stringify(aspect)}`, `Known aspects: ${ASPECTS.join(', ')}.`);
    }
    const version = this.versionAsOf(priceList, asOf);
    const out = [];
    let looked = 0;
    for (const r of version.rules) {
      looked += 1;
      if (r.aspect !== aspect) continue;
      if (!contains(r.valid, event.eventTime)) continue;
      if (!matches(r.scope, event)) continue;
      out.push(r);
    }
    if (this.metrics) this.metrics.rulesEvaluated(looked);
    return { version, rules: out };
  }

  /**
   * The single winning rule of `aspect`, or null.
   *
   * Picking the highest precedence is unambiguous because `loadVersion` refused to store a version
   * where two same-aspect rules at the same precedence could reach one event. If that guarantee
   * ever broke, this would be the place it showed up, so it is asserted rather than assumed.
   */
  resolve(priceList, aspect, event, asOf) {
    const { version, rules } = this.candidates(priceList, aspect, event, asOf);
    if (rules.length === 0) return { version, rule: null };
    const top = rules[0];
    if (rules.length > 1 && rules[1].precedence === top.precedence) {
      throw new RyokinError('E_RESOLUTION_AMBIGUOUS',
        'Two rules of the same aspect tie at the top precedence',
        `${top.id} and ${rules[1].id} both reach this event at precedence ${top.precedence}`,
        'This should have been refused when the version was loaded. It is a bug in conflict '
        + 'detection, not a list that needs fixing.');
    }
    return { version, rule: top };
  }
}
