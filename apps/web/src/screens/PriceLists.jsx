import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { rulesByAspect, windowLabel, isRetroactive, describeError } from '../viewModel.js';

// Price lists, by version, with the thing that actually matters marked: a rule whose VALIDITY
// starts before the version that carries it was RECORDED is retroactive, and a retroactive rule is
// the difference between a change that costs nothing and a change that owes money on periods
// already invoiced. The console says so rather than leaving it to be worked out from two dates.

export default function PriceLists() {
  const [lists, setLists] = useState([]);
  const [selected, setSelected] = useState(null);
  const [versions, setVersions] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.priceLists().then((r) => {
      if (!r.ok) return setError(describeError(r));
      setLists(r.data);
      if (r.data.length > 0) setSelected(r.data[0].name);
      return undefined;
    });
  }, []);

  useEffect(() => {
    if (!selected) return;
    api.versions(selected).then((r) => {
      if (!r.ok) return setError(describeError(r));
      setVersions(r.data);
      return undefined;
    });
  }, [selected]);

  if (error) return <Err e={error} />;

  return (
    <section>
      <div className="tabs">
        {lists.map((l) => (
          <button
            key={l.name}
            className={selected === l.name ? 'on' : ''}
            onClick={() => setSelected(l.name)}
          >
            {l.name}
            <span className="count">{l.versions}</span>
          </button>
        ))}
      </div>

      {versions.map((v) => {
        const grouped = rulesByAspect(v.rules);
        const retro = v.rules.filter((r) => isRetroactive(r, v.recordedFrom));
        return (
          <article className="card" key={v.version}>
            <header>
              <h2>
                Version {v.version}
                <span className="meta">recorded {v.recordedFrom.slice(0, 10)}</span>
              </h2>
              <div className="meta">
                {v.currency} &middot; {v.minorDecimals} decimals &middot;
                negative adjustment: <strong>{v.negativeAdjustmentPolicy}</strong>
              </div>
            </header>

            {retro.length > 0 && (
              <p className="retro">
                {retro.length} rule{retro.length === 1 ? '' : 's'} in this version
                {' '}<strong>reach back before it was recorded</strong>. Every partition already
                valued inside those windows is now worth something different from what was emitted.
              </p>
            )}

            <div className="layers">
              {v.layers.map((l) => (
                <span className="chip" key={l.name}>{l.name} &middot; {l.precedence}</span>
              ))}
            </div>

            {['price', 'allowance', 'cap', 'commitment'].map((aspect) => (
              grouped[aspect].length > 0 && (
                <div className="aspect" key={aspect}>
                  <h3>{aspect}</h3>
                  <table>
                    <thead>
                      <tr>
                        <th>rule</th><th>layer</th><th>prec</th><th>scope</th><th>validity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grouped[aspect].map((r) => (
                        <tr key={r.id} className={isRetroactive(r, v.recordedFrom) ? 'is-retro' : ''}>
                          <td><code>{r.id}</code></td>
                          <td>{r.layer}</td>
                          <td>{r.precedence}</td>
                          <td>
                            {Object.keys(r.scope).length === 0
                              ? <span className="any">any event</span>
                              : Object.entries(r.scope).map(([k, val]) => (
                                <span className="chip sm" key={k}>{k}={val}</span>
                              ))}
                          </td>
                          <td>
                            {windowLabel(r.valid)}
                            {isRetroactive(r, v.recordedFrom) && <span className="tag">retroactive</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ))}
          </article>
        );
      })}
    </section>
  );
}

function Err({ e }) {
  return (
    <div className="err">
      <code>{e.code}</code>
      <p><strong>{e.what}</strong></p>
      <p>{e.why}</p>
      <p className="fix">{e.fix}</p>
    </div>
  );
}
