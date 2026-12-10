function StatCard({ label, value, tone }) {
  return (
    <div className={`stat stat-${tone}`}>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function CategoryBars({ items, total }) {
  if (!items.length) return <p className="muted">Belum ada pesan.</p>;
  return (
    <ul className="bars">
      {items.map(({ category, count }) => {
        const percent = total ? Math.round((count / total) * 100) : 0;
        return (
          <li key={category}>
            <div className="bar-label">
              <span>{category}</span>
              <span>{count} ({percent}%)</span>
            </div>
            <div className="bar-track">
              <div className="bar-fill" style={{ width: `${percent}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function MetricsOverview({ metrics }) {
  const data = metrics ?? { total: 0, escalated: 0, sync_failed: 0, by_category: [] };
  return (
    <section className="metrics">
      <div className="stats">
        <StatCard label="Total pesan masuk" value={data.total} tone="neutral" />
        <StatCard label="Tiket High / Critical" value={data.escalated} tone="alert" />
        <StatCard label="Sinkronisasi gagal" value={data.sync_failed} tone="warn" />
      </div>
      <div className="panel">
        <h2>Distribusi kategori</h2>
        <CategoryBars items={data.by_category} total={data.total} />
      </div>
    </section>
  );
}
