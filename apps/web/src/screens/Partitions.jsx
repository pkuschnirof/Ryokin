import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatMinor, describePartition, describeError } from '../viewModel.js';

// Partitions and their charge lines. A partition is the unit of valuation, not the event, and the
// line keys are what make that visible: a line is "price:<rule>:<tier>", so a partition that
// crossed a tier boundary shows two lines from one rule.

export default function Partitions({ asOf, onChanged }) {
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api.partitions();
    if (!r.ok) return setError(describeError(r));
    setRows(r.data.partitions);
    setError(null);
    return undefined;
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!open) { setDetail(null); return; }
    api.partition(open).then((r) => {
      if (!r.ok) return setError(describeError(r));
      setDetail(r.data);
      return undefined;
    });
  }, [open]);

  async function rate() {
    setBusy(true);
    const r = await api.rate(asOf, new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'));
    setBusy(false);
    if (!r.ok) return setError(describeError(r));
    setError(null);
    await load();
    if (onChanged) onChanged();
    return undefined;
  }

  return (
    <section>
      <div className="bar">
        <button onClick={rate} disabled={busy}>
          {busy ? 'rating...' : `Rate everything as known at ${asOf.slice(0, 10)}`}
        </button>
        <span className="meta">{rows.length} partition(s) with emitted money</span>
      </div>

      {error && (
        <div className="err">
          <code>{error.code}</code>
          <p><strong>{error.what}</strong></p>
          <p>{error.why}</p>
          <p className="fix">{error.fix}</p>
        </div>
      )}

      {rows.length === 0 && !error && (
        <p className="empty">
          Nothing has been charged yet. Ingest events and rate them, or run
          {' '}<code>npm run rate</code> against the engine.
        </p>
      )}

      {rows.length > 0 && (
        <table className="wide">
          <thead>
            <tr>
              <th>subscriber</th><th>period</th><th>dimensions</th>
              <th>lines</th><th>adjustments</th><th className="num">emitted</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const d = describePartition(p.partitionKey);
              return (
                <tr key={p.partitionKey} className={open === p.partitionKey ? 'on' : ''}>
                  <td><code>{d.subscriber}</code></td>
                  <td>{d.periodId}</td>
                  <td>
                    {Object.entries(d.dims).map(([k, v]) => (
                      <span className="chip sm" key={k}>{k}={v}</span>
                    ))}
                  </td>
                  <td>{p.charges}</td>
                  <td>{p.adjustments === 0 ? <span className="any">none</span> : p.adjustments}</td>
                  <td className="num">{formatMinor(p.emittedMinor)}</td>
                  <td>
                    <button
                      className="link"
                      onClick={() => setOpen(open === p.partitionKey ? null : p.partitionKey)}
                    >
                      {open === p.partitionKey ? 'hide' : 'lines'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {detail && (
        <article className="card">
          <header><h2>{detail.partitionKey}</h2></header>
          <table>
            <thead>
              <tr>
                <th>line</th><th>rule</th><th>kind</th>
                <th className="num">quantity</th><th className="num">amount</th><th>valuation</th>
              </tr>
            </thead>
            <tbody>
              {detail.charges.map((c) => (
                <tr key={c.lineKey}>
                  <td><code>{c.lineKey}</code></td>
                  <td><code>{c.ruleId}</code></td>
                  <td>{c.kind}</td>
                  <td className="num">{c.quantity.toLocaleString('en-US')}</td>
                  <td className="num">{formatMinor(c.amountMinor)}</td>
                  <td><code className="hash">{c.valuationHash}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="meta">
            Charges are immutable. Changing what was charged happens by emitting an adjustment
            against the same partition, and nothing in this distribution does that.
          </p>
        </article>
      )}
    </section>
  );
}
