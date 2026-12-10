const API_BASE = import.meta.env.VITE_API_BASE || '/api';

export const CATEGORIES = ['Bug/Technical Issue', 'Billing', 'Feature Request', 'General Inquiry'];
export const URGENCIES = ['Low', 'Medium', 'High', 'Critical'];

// Every backend answer has the shape { success, data, error }.
async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
  } catch {
    throw new Error('Backend tidak bisa dihubungi. Pastikan service backend jalan.');
  }

  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) {
    throw new Error(body?.error || `Request gagal (HTTP ${response.status})`);
  }
  return body.data;
}

export const fetchMetrics = () => request('/metrics');

export const fetchMessages = (urgency) =>
  request(urgency ? `/messages?urgency=${encodeURIComponent(urgency)}` : '/messages');

export const overrideCategory = (id, category) =>
  request(`/messages/${id}/category`, { method: 'PATCH', body: JSON.stringify({ category }) });

export const retrySync = (id) => request(`/messages/${id}/retry-sync`, { method: 'POST' });

export const reprocessMessage = (id) => request(`/messages/${id}/reprocess`, { method: 'POST' });

export const sendTestMessage = (payload) =>
  request('/webhooks/incoming-message', { method: 'POST', body: JSON.stringify(payload) });
