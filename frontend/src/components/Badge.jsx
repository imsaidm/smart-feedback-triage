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

export function SyncBadge({ label, status, error }) {
  return (
    <span className={`sync sync-${toClassName(status)}`} title={error || ''}>
      {label}: {SYNC_LABELS[status] || status}
    </span>
  );
}
