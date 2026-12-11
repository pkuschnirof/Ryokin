import { useCallback, useEffect, useState } from 'react';
import { api, BASE } from './api.js';
import { describeError } from './viewModel.js';
import PriceLists from './screens/PriceLists.jsx';
import Partitions from './screens/Partitions.jsx';
import Invariant from './screens/Invariant.jsx';
import Revaluation from './screens/Revaluation.jsx';

// The console. Four screens, and the one that matters most is the invariant: it is the only place
// where the state of the ledger is held against what the price list currently says, which is the
// thing the hard core has to keep true.

const SCREENS = [
  ['pricelists', 'Price lists'],
  ['partitions', 'Partitions'],
  ['invariant', 'Invariant'],
  ['revaluation', 'Revaluation'],
];

export default function App() {
  const [screen, setScreen] = useState('pricelists');
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  // Rating is bitemporal, so the console carries an asOf everywhere instead of meaning "now".
  const [asOf, setAsOf] = useState('2026-04-20T00:00:00Z');

  const refresh = useCallback(async () => {
    const r = await api.status();
    if (r.ok) { setStatus(r.data); setError(null); } else { setError(describeError(r)); }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="app">
      <header>
        <div className="brand">
          <strong>Ryokin</strong>
          <span className="sub">rating engine</span>
        </div>
        <div className="asof">
          <label htmlFor="asof">as known at</label>
          <input
            id="asof"
            value={asOf}
            onChange={(e) => setAsOf(e.target.value)}
            spellCheck={false}
          />
        </div>
        {status && (
          <div className="facts">
            <span className="chip">{status.profile}</span>
            <span className="chip">{status.events} events</span>
            <span className="chip">{status.charges} charges</span>
            <span className="chip">{status.adjustments} adjustments</span>
          </div>
        )}
      </header>

      {error && (
        <div className="err">
          <code>{error.code}</code>
          <p><strong>{error.what}</strong></p>
          <p>{error.why}</p>
          <p className="fix">{error.fix}</p>
        </div>
      )}

      {status && !status.implemented.retroactiveRevaluation && (
        <div className="gap">
          This instance rates and values at any <code>asOf</code>, and cannot apply a retroactive
          correction: there is nothing here that works out which partitions a price-list delta
          reaches, nor reconciles a new valuation against money already emitted. That gap is the
          project, and the <strong>Revaluation</strong> screen shows exactly what the engine says
          when asked.
        </div>
      )}

      <nav>
        {SCREENS.map(([id, label]) => (
          <button
            key={id}
            className={screen === id ? 'on' : ''}
            onClick={() => setScreen(id)}
          >
            {label}
          </button>
        ))}
        <span className="spacer" />
        <span className="base">{BASE}</span>
      </nav>

      <main>
        {screen === 'pricelists' && <PriceLists />}
        {screen === 'partitions' && <Partitions asOf={asOf} onChanged={refresh} />}
        {screen === 'invariant' && <Invariant asOf={asOf} />}
        {screen === 'revaluation' && <Revaluation asOf={asOf} />}
      </main>
    </div>
  );
}
