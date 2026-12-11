import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatMinor, describePartition, summariseInvariant, describeError } from '../viewModel.js';

// The screen that matters. For every partition with emitted money it holds
//
//     sum(charges) + sum(adjustments)  ==  valuation under the list as known at asOf
//
// against the engine, and reports the drift per partition. Money owed back and money under-charged
// are kept apart rather than netted: a partition owing ten and another short by ten is not a system
// in balance, it is two errors.
//
// Move asOf past a retroactive correction and this goes red. That is not a bug in the console --
// it is the thing the hard core has to make go green again, by emitting adjustments exactly once.

export default function Invariant({ asOf }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    setBusy(true);
    const r = await api.invariant(asOf);
    setBusy(false);
    if (!r.ok) { setError(describeError(r)); setResult(null); return; }
    setError(null);
    setResult(r.data);
  }, [asOf]);

  useEffect(() => { check(); }, [check]);

  const s = result ? summariseInvariant(result) : null;

  return (
    <section>
      <div className="bar">
        <button onClick={check} disabled={busy}>
          {busy ? 'checking...' : `Check as known at ${asOf.slice(0, 10)}`}
        </button>
      </div>

      {error && (
        <div className="err">
          <code>{error.code}</code>
          <p><strong>{error.what}</strong></p>
          <p>{error.why}</p>
          <p className="fix">{error.fix}</p>
        </div>
      )}

      {s && (
        <article className={`card invariant ${s.ok ? 'good' : 'bad'}`}>
          <header>
            <h2>{s.ok ? 'In balance' : 'Out of balance'}</h2>
            <div className="meta">{s.checked} partition(s) checked at {asOf}</div>
          </header>

          {s.ok ? (
            <p>
              Every partition with emitted money is worth exactly what was emitted for it. That is
              the invariant, and it is checked for all of them rather than sampled.
            </p>
          ) : (
            <>
              <div className="totals">
                <div>
                  <span className="k">owed back</span>
                  <span className="v">{formatMinor(s.owedBackMinor)}</span>
                  <span className="n">{s.owedBackCount} partition(s)</span>
                </div>
                <div>
                  <span className="k">under-charged</span>
                  <span className="v">{formatMinor(s.underChargedMinor)}</span>
                  <span className="n">{s.underChargedCount} partition(s)</span>
                </div>
              </div>
              <p>
                These partitions were charged under an earlier view of the price list. Under the
                list as known at <code>{asOf}</code> they are worth something else, and nothing has
                reconciled the difference. Emitting it &mdash; once, as an adjustment, with a credit
                note where the amount is negative &mdash; is the hard core of the project.
              </p>
              <table className="wide">
                <thead>
                  <tr>
                    <th>subscriber</th><th>period</th><th>dimensions</th>
                    <th className="num">emitted</th><th className="num">worth now</th>
                    <th className="num">drift</th>
                  </tr>
                </thead>
                <tbody>
                  {result.failures.slice(0, 200).map((f) => {
                    const d = describePartition(f.partitionKey);
                    return (
                      <tr key={f.partitionKey}>
                        <td><code>{d.subscriber}</code></td>
                        <td>{d.periodId}</td>
                        <td>
                          {Object.entries(d.dims).map(([k, v]) => (
                            <span className="chip sm" key={k}>{k}={v}</span>
                          ))}
                        </td>
                        <td className="num">{formatMinor(f.emitted)}</td>
                        <td className="num">{formatMinor(f.valuationMinor)}</td>
                        <td className={`num ${f.drift > 0 ? 'owed' : 'short'}`}>
                          {formatMinor(f.drift)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {result.failures.length > 200 && (
                <p className="meta">
                  {result.failures.length - 200} more not shown.
                </p>
              )}
            </>
          )}
        </article>
      )}
    </section>
  );
}
