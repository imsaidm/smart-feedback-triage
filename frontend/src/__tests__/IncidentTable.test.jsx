import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import IncidentTable from '../components/IncidentTable.jsx';

afterEach(cleanup);

const NOW = new Date().toISOString();

function row(overrides = {}) {
  return {
    id: 1,
    message_id: 'MSG-1',
    customer_name: 'Budi Santoso',
    sender_phone: '+6281234567890',
    sent_at: NOW,
    message_text: 'Aplikasi force close saat bayar',
    summary: 'Aplikasi crash di halaman pembayaran.',
    triage_status: 'done',
    triage_source: 'llm',
    category: 'Bug/Technical Issue',
    category_overridden: false,
    sentiment: 'Negative',
    urgency: 'High',
    notion_status: 'synced',
    notion_error: null,
    whatsapp_status: 'synced',
    whatsapp_error: null,
    updated_at: NOW,
    ...overrides,
  };
}

function renderTable(rows, handlers = {}) {
  const props = { onCategoryChange: vi.fn(), onRetry: vi.fn(), onReprocess: vi.fn(), ...handlers };
  render(<IncidentTable rows={rows} {...props} />);
  return props;
}

describe('IncidentTable', () => {
  test('shows message, AI summary, urgency badge and sync status', () => {
    renderTable([row()]);

    expect(screen.getByText('Aplikasi force close saat bayar')).toBeTruthy();
    expect(screen.getByText(/Aplikasi crash di halaman pembayaran/)).toBeTruthy();
    expect(screen.getByText('High').className).toContain('badge-high');
    expect(screen.getByText('Notion: Terkirim')).toBeTruthy();
    expect(screen.getByText('WhatsApp: Terkirim')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry sync' })).toBeNull();
  });

  test('a failed sync shows the error and a working Retry sync button', () => {
    const { onRetry } = renderTable([row({ notion_status: 'failed', notion_error: 'notion responded 503 (HTTP 503)' })]);

    expect(screen.getByText('Notion: Gagal')).toBeTruthy();
    expect(screen.getByText('notion responded 503 (HTTP 503)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry sync' }));

    expect(onRetry).toHaveBeenCalledWith(1);
  });

  test('a sync stuck in "pending" for over a minute can be retried', () => {
    const oldTime = new Date(Date.now() - 5 * 60_000).toISOString();
    renderTable([row({ notion_status: 'pending', whatsapp_status: 'pending', updated_at: oldTime })]);

    expect(screen.getByRole('button', { name: 'Retry sync' })).toBeTruthy();
  });

  test('changing the category calls the override handler', () => {
    const { onCategoryChange } = renderTable([row()]);

    fireEvent.change(screen.getByLabelText('Kategori pesan MSG-1'), { target: { value: 'Billing' } });

    expect(onCategoryChange).toHaveBeenCalledWith(1, 'Billing');
  });

  test('a fallback triage offers "Analisis ulang"', () => {
    const { onReprocess } = renderTable([row({ triage_source: 'fallback', urgency: 'Medium', notion_status: 'not_required', whatsapp_status: 'not_required' })]);

    fireEvent.click(screen.getByRole('button', { name: 'Analisis ulang' }));

    expect(onReprocess).toHaveBeenCalledWith(1);
    expect(screen.getByText('Notion: Tidak perlu')).toBeTruthy();
  });

  test('shows a short note when the filter has no messages', () => {
    renderTable([]);

    expect(screen.getByText('Tidak ada pesan untuk filter ini.')).toBeTruthy();
  });

  test('one row per message', () => {
    renderTable([row(), row({ id: 2, message_id: 'MSG-2', customer_name: 'Sari' })]);

    const body = screen.getAllByRole('rowgroup')[1];
    expect(within(body).getAllByRole('row')).toHaveLength(2);
  });
});
