# Decisions

Decisions that the code cannot explain by itself, with the reasoning that produced them. Dated,
and never edited after the fact: a decision that turned out wrong gets a new entry that supersedes
it, because the record of what we believed when we chose is worth more than a tidy list.

---

## 2026-12-11 — A negative adjustment goes out as a credit note

**The question.** When a retroactive price correction makes a period worth *less* than what was
already charged and invoiced, how does the money go back?

**The three options.**

| Option | What it does | Why not |
| --- | --- | --- |
| **Credit note** | A document of its own, against the period that was wrong | *Chosen* |
| Offset against the open period | Quietly reduces the next invoice | The subscriber sees a smaller bill with no explanation, and the correction becomes invisible to anyone reconciling a single period |
| Park for human review | Holds the partition and waits | Does not scale: a correction reaching 240,000 partitions would need 240,000 decisions, and the ones nobody gets to are money silently withheld |

**Decided: credit note.** It is the only one of the three that leaves a document the subscriber can
see and an auditor can follow back to the period it corrects. The other two are still in the
vocabulary (`NEGATIVE_ADJUSTMENT_POLICIES` in `apps/api/src/model/charges.js`) because some
verticals genuinely need them — a wholesale account with a running balance is better served by an
offset — but they are not the default, and nothing selects one by omission.

**Where it lives.** `negativeAdjustmentPolicy` on every price-list version document, defaulting to
`credit_note`, asserted for every shipped definition in `apps/api/test/definitions.test.js`. It is
in the data rather than in the code so that the engine cannot be built in a way that assumes one
answer: when revaluation is implemented it has to read the policy, and a version that declares
nothing takes the decided default rather than whatever the code happens to do.

**Why decide it now, before the code exists.** Because this is the decision an algorithm cannot
make. Which option is right depends on the vertical and on the billing relationship, not on the
arithmetic, and a system that reaches the question at runtime with no declared answer will pick one
by accident — usually the cheapest to implement, which is the offset, which is also the one that
hides the correction.

---

## 2026-12-11 — Money is integer minor units; rates are integer nano per unit

**Decided.** No floating point anywhere on the rating path. Amounts are integer counts of minor
units. Rates are integers of nano-units per unit of quantity, so `0.0035` minor units per byte is
stored as `3500000`.

**Why nano rather than a decimal library.** `quantity * rate` has to be exact, and a quantity can
be large — a month of bytes comfortably exceeds 2^40 — so the product overflows the safe integer
range of a double. The multiplication happens in `BigInt` and only the final amount, which is
small, comes back as a `Number`. A decimal library would do the same thing with a dependency; the
engine has none, and the edge does not get to be the exception.

**The consequence that matters.** Rounding is a property of a whole partition, not of one line, so
it happens once in `money.allocate()`. The parts must sum to the whole exactly, and the leftover
minor units are handed to the lines with the largest discarded fraction, **tie-broken on the line
key and never on array position**. If the allocation depended on traversal order, re-valuing a
partition that no price change touched could move a minor unit between lines and emit an adjustment
of one cent corresponding to nothing. One cent per partition per cycle, across a million
subscribers and twelve periods, is noise that buries every real adjustment.

---

## 2026-12-11 — Two rules that can reach one event at equal precedence are refused at load

**Decided.** Within one aspect — price, allowance, cap, commitment — two rules at the same
precedence whose scopes can reach the same event and whose validity windows overlap are a conflict,
and the version does not load. The engine does not break the tie.

**Why not break it.** The obvious tie-breaks are scope specificity and array order. Order is worst:
it works by accident and changes the day the list is built differently, and nothing announces it.
Specificity is defensible but silently makes a whole class of mistake invisible — a campaign written
one layer too low still prices events, just not the ones the author meant. Refusing means the
mistake is found by whoever is loading the list, which is the only moment somebody is in a position
to fix it.

**The cost.** Price lists have to be written with layers in mind, and a catch-all rule needs a layer
of its own. That is visible in every shipped definition: `floor-any` sits at precedence 50 under
`base`, because an empty scope reaches every event and at equal precedence it would conflict with
everything.

---

## 2026-12-11 — Allowance, cap and commitment are resolved against the partition, not an event

**Decided.** The three partition-level aspects are resolved once, against a probe built from the
partition itself. A rule of those aspects may only be scoped by attributes the partition fixes —
`subscriber` plus whatever the profile aggregates by — and a price list that breaks this is refused
for that profile.

**Why it needed a rule.** A cap is a property of a monthly bill, not of a call. If a cap were scoped
by something that varies inside the partition, resolving it would mean choosing whichever event
happened to be looked at first, and the valuation would then depend on arrival order.

**What the check caught.** The first implementation validated only the rule that was *resolved*,
which meant a too-finely-scoped cap was never matched by the probe and was therefore **ignored in
silence** — a cap somebody negotiated quietly not existing. The check now runs once per rating run
over every partition-level rule in the version in force, whether or not it would have matched. A
test pins both halves down.

---

## 2026-12-11 — Free units do not consume tier capacity

**Decided.** An allowance reduces the chargeable quantity, and the chargeable quantity starts the
tier ladder at zero. A subscriber with 500 free units and 1500 consumed is priced as 1000 units
beginning at tier one, not as 1000 units beginning at position 500.

**Why write it down.** Both readings are defensible and the difference is money. It is the common
commercial reading, and leaving it to be inferred from the code is how two people end up with two
answers about the same invoice.

---

## 2026-12-11 — The corpus is a committed generator, not a stored dataset

**Decided.** `apps/api/src/corpus/generator.js` plus a seed. The same seed produces the same events
byte for byte on any machine.

**Why.** The volume target is 120 million events, which is tens of gigabytes as a file and
unreviewable as a commit. A generator is readable — you can see what it contains — and anyone can
reproduce a measurement without downloading anything. The random source is a xorshift written out
in the file rather than taken from a library, so the stream cannot change under us when a
dependency is upgraded.

**What it has to contain, and does.** Events out of order within a period; events arriving days
late; partitions that cross a tier boundary; subscribers who miss their commitment; subscribers who
change product mid-period. A corpus where everything arrives in order and no period crosses a tier
passes on the first day and proves nothing — and the first calibration of this one did exactly
that, until the tier boundary and the generated volumes were set against each other on purpose.
