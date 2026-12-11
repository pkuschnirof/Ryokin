import { useState } from 'react';
import { api } from '../api.js';
import { describeError } from '../viewModel.js';

// This screen exists to show the gap honestly.
//
// Asking for a retroactive revaluation returns 501 with the four fields, and the console renders
// them as they came rather than translating them into "something went wrong". A reviewer should be
// able to open this, press the button, and read the engine's own account of what it cannot do.

export default function Revaluation({ asOf }) {
  const [answer, setAnswer] = useState(null);
  const [busy, setBusy] = useState(false);

  async function ask() {
    setBusy(true);
    const r = await api.revalue(asOf);
    setBusy(false);
    setAnswer(r.ok ? { ok: true, data: r.data } : { ok: false, error: describeError(r), status: r.status });
  }

  return (
    <section>
      <article className="card">
        <header><h2>Retroactive revaluation</h2></header>
        <p>
          Correcting a price list with retroactive validity means re-valuing the partitions the
          change reaches and emitting the difference against money that has already left the
          building. Three things have to exist for that, and none of them does here:
        </p>
        <ol>
          <li>
            <strong>Selecting the partitions.</strong> A rule reaches events through a predicate
            over attributes, not a key, so the set of partitions it touches cannot be looked up. It
            has to be indexed in reverse, and the selected set has to be exactly the set whose
            valuation changes &mdash; neither short, which leaves money uncorrected, nor long, which
            drags the cost of a correction back towards the cost of everything.
          </li>
          <li>
            <strong>Re-valuing them.</strong> The unit is the partition, never the event: tiers,
            allowances, caps and commitments make a charge depend on the running aggregate, so
            correcting a rate that touches the third event can move the four-thousandth into a
            different tier.
          </li>
          <li>
            <strong>Emitting the difference exactly once.</strong> Even if the revaluation is
            triggered twice, even if the process dies mid-batch, even if two corrections land on the
            same partition at the same time. Where the difference is negative against an invoiced
            period, the declared policy for this engine is a <strong>credit note</strong>.
          </li>
        </ol>
        <div className="bar">
          <button onClick={ask} disabled={busy}>
            {busy ? 'asking...' : `Ask the engine to revalue as of ${asOf.slice(0, 10)}`}
          </button>
        </div>
      </article>

      {answer && !answer.ok && (
        <div className="err">
          <div className="meta">HTTP {answer.status}</div>
          <code>{answer.error.code}</code>
          <p><strong>{answer.error.what}</strong></p>
          <p>{answer.error.why}</p>
          <p className="fix">{answer.error.fix}</p>
        </div>
      )}

      {answer && answer.ok && (
        <div className="card">
          <p>
            The engine answered without raising. If that is what happened, retroactive revaluation
            has been built and this screen needs rewriting.
          </p>
          <pre>{JSON.stringify(answer.data, null, 2)}</pre>
        </div>
      )}
    </section>
  );
}
