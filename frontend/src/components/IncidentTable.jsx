import { useState } from 'react';
import { Badge, SyncBadge } from './Badge.jsx';
import { CATEGORIES } from '../api.js';

const ESCALATED = ['High', 'Critical'];

function formatTime(value) {
  return value ? new Date(value).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '-';
}

// A sync still "pending" after a minute was most likely cut off by a restart.
const STUCK_AFTER_MS = 60_000;

function isStuck(status, updatedAt) {
  return status === 'pending' && Date.now() - new Date(updatedAt).getTime() > STUCK_AFTER_MS;
}

function canRetry(row) {
  if (!ESCALATED.includes(row.urgency)) return false;
  return [row.notion_status, row.whatsapp_status].some((status) => status === 'failed' || isStuck(status, row.updated_at));
}

function canReprocess(row) {
  return row.triage_status === 'failed' || row.triage_source === 'fallback' || isStuck(row.triage_status, row.updated_at);
}

function Row({ row, onCategoryChange, onRetry, onReprocess }) {
  const [busy, setBusy] = useState(false);

  const run = async (action) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr>
      <td>
        <div className="customer">{row.customer_name}</div>
        <div className="muted small">{row.sender_phone}</div>
        <div className="muted small">{formatTime(row.sent_at)}</div>
      </td>
      <td className="message-cell">
        <div>{row.message_text}</div>
        {row.summary && <div className="summary">AI: {row.summary}</div>}
        {canReprocess(row) && (
          <div className="warn-text small">
            Analisis AI gagal, perlu cek manual.{' '}
            <button type="button" className="link-button" disabled={busy} onClick={() => run(() => onReprocess(row.id))}>
              Analisis ulang
            </button>
          </div>
        )}
      </td>
      <td>
        <select
          value={row.category || ''}
          disabled={busy || !row.category}
          onChange={(event) => run(() => onCategoryChange(row.id, event.target.value))}
          aria-label={`Kategori pesan ${row.message_id}`}
        >
          {!row.category && <option value="">Menunggu analisis</option>}
          {CATEGORIES.map((category) => (
            <option key={category} value={category}>{category}</option>
          ))}
        </select>
        {row.category_overridden && <div className="muted small">diubah manual</div>}
      </td>
      <td>
        <Badge kind="urgency" value={row.urgency} />
        <div className="small muted">{row.sentiment || ''}</div>
      </td>
      <td>
        <div className="sync-list">
          <SyncBadge label="Notion" status={row.notion_status} error={row.notion_error} />
          <SyncBadge label="WhatsApp" status={row.whatsapp_status} error={row.whatsapp_error} />
        </div>
        {canRetry(row) && (
          <button type="button" className="retry" disabled={busy} onClick={() => run(() => onRetry(row.id))}>
            {busy ? 'Mencoba...' : 'Retry sync'}
          </button>
        )}
      </td>
    </tr>
  );
}

export default function IncidentTable({ rows, onCategoryChange, onRetry, onReprocess }) {
  if (!rows.length) return <p className="muted panel">Tidak ada pesan untuk filter ini.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Pelanggan</th>
            <th>Pesan &amp; ringkasan AI</th>
            <th>Kategori</th>
            <th>Urgensi</th>
            <th>Sinkronisasi</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row key={row.id} row={row} onCategoryChange={onCategoryChange} onRetry={onRetry} onReprocess={onReprocess} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
