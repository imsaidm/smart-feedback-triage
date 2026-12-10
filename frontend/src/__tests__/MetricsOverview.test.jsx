import { afterEach, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import MetricsOverview from '../components/MetricsOverview.jsx';

afterEach(cleanup);

test('shows totals and category share', () => {
  render(
    <MetricsOverview
      metrics={{ total: 4, escalated: 2, sync_failed: 1, by_category: [{ category: 'Billing', count: 3 }, { category: 'Feature Request', count: 1 }] }}
    />
  );

  expect(screen.getByText('Total pesan masuk').previousSibling.textContent).toBe('4');
  expect(screen.getByText('Tiket High / Critical').previousSibling.textContent).toBe('2');
  expect(screen.getByText('Sinkronisasi gagal').previousSibling.textContent).toBe('1');
  expect(screen.getByText('3 (75%)')).toBeTruthy();
  expect(screen.getByText('1 (25%)')).toBeTruthy();
});

test('renders before the first load without crashing', () => {
  render(<MetricsOverview metrics={null} />);

  expect(screen.getByText('Belum ada pesan.')).toBeTruthy();
});
