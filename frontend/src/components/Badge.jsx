const SYNC_LABELS = {
  not_required: 'Tidak perlu',
  pending: 'Proses',
  synced: 'Terkirim',
  failed: 'Gagal',
};

function toClassName(value) {
  return String(value || 'none').toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

export function Badge({ kind, value }) {
  return <span className={`badge badge-${kind} badge-${toClassName(value)}`}>{value || '-'}</span>;
}

// The error text is shown, not hidden in a tooltip: the operator needs to
// know whether a retry makes sense (a 503 does, a bad Notion database id does not).
export function SyncBadge({ label, status, error }) {
  return (
    <div>
      <span className={`sync sync-${toClassName(status)}`}>
        {label}: {SYNC_LABELS[status] || status}
      </span>
      {status === 'failed' && error && <div className="sync-error">{error}</div>}
    </div>
  );
}
