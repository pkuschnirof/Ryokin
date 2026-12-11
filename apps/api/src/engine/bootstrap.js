// Assembles an instance: profile, price-list store with its versions loaded, ledger, rater and
// metrics. One call, no globals, no singletons -- the tests build a whole system per test and
// that is the only reason the suite can be read.

import { Metrics } from './metrics.js';
import { PriceListStore } from '../store/pricelistStore.js';
import { Ledger, EventLog } from '../store/memoryStore.js';
import { NaiveRater } from '../rating/naiveRater.js';
import { loadProfile, loadPriceListVersions, validateProfile } from '../config/profile.js';

export function buildSystem({ profile = null, profileSlug = undefined, loadDefinitions = true } = {}) {
  const prof = profile ? validateProfile(profile) : loadProfile(profileSlug);
  const metrics = new Metrics();
  const store = new PriceListStore({ metrics });
  if (loadDefinitions) {
    for (const doc of loadPriceListVersions(prof.priceList)) store.load(doc);
  }
  const ledger = new Ledger();
  const events = new EventLog();
  const rater = new NaiveRater({ store, profile: prof, metrics });
  return { profile: prof, metrics, store, ledger, events, rater };
}
