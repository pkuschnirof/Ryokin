# Ryokin

A generic, configurable rating engine. Usage events in, charges out. What decides the price is not
code — it is declarative data: layered price lists with validity windows, graduated tiers, free
allowances, caps and minimum commitments. One instance per operator, the same code everywhere, the
vertical in a profile.

Nothing in `apps/api/src` branches on the vertical. Adding one is a JSON file.

```
npm install
npm test              # the engine: 77 tests
npm run test:web      # the console view model: 9 tests
npm run corpus        # a readable slice of the generated corpus
npm run baseline      # what rating costs today, and how that cost grows with the catalogue
npm run rate          # rate a corpus, then watch the retroactive correction have nowhere to go
npm run serve         # the HTTP surface on :4100
npm run dev:web       # the console on :5190
```

## What is here, and what is deliberately not

The engine rates correctly and values at any point in time. What it cannot do is **apply a
retroactive correction**, and that is not an oversight — it is the ceiling this codebase was built
to have.

| Piece | State |
| --- | --- |
| Event ingestion, HTTP surface, append-only event log | Works |
| Declarative price lists: layers, tiers, allowances, caps, commitments | Works |
| Conflict detection — an ambiguous price list does not load | Works |
| Bitemporal resolution: "what did the list say about February, as we knew it in March" | Works, **by scanning every version and every rule** |
| Partition valuation: running aggregate, tiered allocation, exact rounding | Works |
| Immutable charges, and the sum invariant checked across every partition | Works |
| `NaiveRater` — walks the whole catalogue per event | Works, and slow on purpose |
| **Retroactive revaluation** | **Not implemented.** `POST /api/revaluations` answers 501 with the reason |
| **Partition selection from a price-list delta** | **Not implemented.** There is no inverted index over rule scopes |

The slow parts are the point. `NaiveRater`, `PeriodAggregator` and `PriceListStore` are correct and
simple enough to believe, which makes them the **oracle**: anything faster has to produce the same
charges, to the cent, over the whole corpus. A faster engine with no oracle is a faster engine
nobody can check.

## The fact everything else follows from

**A charge is not a function of its event.**

If the first gigabyte is priced one way and the rest another, the charge for event number four
thousand depends on every event before it in the period. The same is true of a free allowance, a
monthly cap and a minimum commitment. The charge depends on where the event sits in a running
aggregate — so the unit of valuation is the **partition**: a subscriber, a period, and the values of
the attributes the profile aggregates by.

Three consequences:

1. **You cannot re-value one event.** Correcting a rate that touches the third event can move the
   four-thousandth into a different tier.
2. **You cannot re-value everything either.** At the volume this is aimed at there are twelve
   million partitions, so a correction has to be narrowed to the ones it actually reaches — and a
   rule's reach is a *predicate over attributes*, not a key. Narrowing it is an inverted-index
   problem, and the selected set has to be exactly the set whose valuation changes: short leaves
   money uncorrected, long drags the cost of a correction back towards the cost of everything.
3. **A late event and a retroactive price change are the same problem.** Both are an insertion into
   the middle of an ordered aggregate. One mechanism has to handle both, or the two will diverge
   and the difference will turn up on an invoice.

## Two axes of time, kept apart

A price list version carries `recordedFrom` — when we learned it. A rule inside it carries a
validity window — which consumption it governs. Collapsing the two into one "effective date" is the
mistake the model exists to prevent.

`definitions/pricelists/generic-retail/v2.json` ships a real case: recorded in April, valid back to
January, correcting the second data tier. Twenty gigabytes consumed in February is worth 62.00 as
the list was known then and 52.50 as it is known now. That partition owes 9.50 back — a negative
adjustment, which by [decided policy](docs/DECISIONS.md) goes out as a credit note.

Rate under February and then check the invariant under April, and it goes red by exactly that
amount:

```
sum(charges) + sum(adjustments)  ==  valuation under the list as known at asOf
```

That is checked for every partition rather than sampled, and the Invariant screen of the console
shows the drift per partition. Making it go green again — by emitting adjustments exactly once,
even across retries and crashes and concurrent corrections — is the work this codebase is waiting
for.

## Money

Integer minor units everywhere; rates are integers of nano-units per unit of quantity. No floating
point on the rating path, and a `BigInt` for the one multiplication that overflows a double.
Rounding happens once per partition, and the parts sum to the whole exactly — tie-broken on the
line key, never on array position, because an allocation that depended on traversal order would
emit one-cent adjustments corresponding to nothing. See [docs/DECISIONS.md](docs/DECISIONS.md).

## Layout

```
apps/api/            the engine. zero runtime dependencies, node --test
  src/money.js       integer money and the one rounding rule
  src/time.js        the two axes, and the canonical order of a partition
  src/scope.js       matching an event, and intersecting two predicates
  src/model/         price list, events, partitions, charges and the sum invariant
  src/store/         price-list versions (scanned), the ledger, the event log
  src/rating/        the naive rater, the aggregator, the allocator -- and the gap
  src/corpus/        the seeded generator
  src/http/          node:http and nothing else
apps/web/            the console. react + vite
definitions/
  profiles/          one per vertical: generic, telecom
  pricelists/        versions, restated in full, each stamped with when we learned it
docs/DECISIONS.md    the decisions the code cannot explain by itself
```

## Measuring

`npm run baseline` reports **rules evaluated per event** before it reports throughput, and it runs
the sweep at every catalogue size the shipped versions give it. That order is deliberate: wall-clock
time depends on the machine and hides the failure that matters, which is a list being walked once
per event. A counter cannot hide it.

## Scope

No machine learning: this is interval arithmetic and integer money. No model, no training, no
inference, and no dependency on any model provider. Nothing on the security side either — the engine
decides what something costs, not who may see it. Invoicing is out of scope: the engine produces
charges and adjustments, and what happens to them belongs to something else.

## License

Copyright 2026 Pablo Kuschniroff, published under the name Yujin (rpaforce.com).

Licensed under the Apache License, Version 2.0. See [`LICENSE`](LICENSE), or
<http://www.apache.org/licenses/LICENSE-2.0>. Attribution requirements are in
[`NOTICE`](NOTICE); Section 4(d) of the License requires a Derivative Work to reproduce them.
