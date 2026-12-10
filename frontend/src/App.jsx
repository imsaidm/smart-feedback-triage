import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchMessages, fetchMetrics, overrideCategory, reprocessMessage, retrySync, URGENCIES } from './api.js';
import MetricsOverview from './components/MetricsOverview.jsx';
import IncidentTable from './components/IncidentTable.jsx';
import SimulateMessage from './components/SimulateMessage.jsx';

const REFRESH_MS = 5000;

export default function App() {
  const [metrics, setMetrics] = useState(null);
  const [rows, setRows] = useState([]);
  const [urgency, setUrgency] = useState('');
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  // Polling and filter changes can overlap; only the newest request may update the screen,
  // so a slow answer for an old filter never replaces the rows of the current one.
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    latestRequest.current += 1;
    const requestId = latestRequest.current;
    try {
      const [nextMetrics, nextRows] = await Promise.all([fetchMetrics(), fetchMessages(urgency)]);
      if (requestId !== latestRequest.current) return;
      setMetrics(nextMetrics);
      setRows(nextRows);
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      if (requestId === latestRequest.current) setError(err.message);
    }
  }, [urgency]);

  // Load now, then refresh every few seconds so new messages show up.
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const runAction = async (action) => {
    try {
      await action();
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <main className="page">
      <header className="header">
        <div>
          <h1>Customer Feedback &amp; Incident Triage</h1>
          <p className="muted small">
            {lastUpdated ? `Diperbarui ${lastUpdated.toLocaleTimeString('id-ID')}` : 'Memuat...'} · refresh otomatis tiap 5 detik
          </p>
        </div>
      </header>

      {error && <div className="error-banner" role="alert">{error}</div>}

      <MetricsOverview metrics={metrics} />
      <SimulateMessage onSent={() => setTimeout(load, 800)} />

      <section className="panel">
        <div className="feed-head">
          <h2>Incident feed</h2>
          <label className="filter">
            Urgensi
            <select value={urgency} onChange={(event) => setUrgency(event.target.value)}>
              <option value="">Semua</option>
              {URGENCIES.map((level) => (
                <option key={level} value={level}>{level}</option>
              ))}
            </select>
          </label>
        </div>
        <IncidentTable
          rows={rows}
          onCategoryChange={(id, category) => runAction(() => overrideCategory(id, category))}
          onRetry={(id) => runAction(() => retrySync(id))}
          onReprocess={(id) => runAction(() => reprocessMessage(id))}
        />
      </section>
    </main>
  );
}
