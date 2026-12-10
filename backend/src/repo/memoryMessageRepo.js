const { ESCALATION_URGENCIES } = require('../constants');
const { UPDATABLE_COLUMNS } = require('./pgMessageRepo');

const NEW_ROW_DEFAULTS = Object.freeze({
  triage_status: 'pending',
  triage_source: null,
  category: null,
  category_overridden: false,
  sentiment: null,
  urgency: null,
  summary: null,
  notion_status: 'not_required',
  notion_ticket_id: null,
  notion_error: null,
  whatsapp_status: 'not_required',
  whatsapp_message_id: null,
  whatsapp_error: null,
  sync_attempts: 0,
});

/**
 * In-memory repository with the same interface as the Postgres one.
 * Used by the automated tests so they run without a database.
 * Rows are replaced on every update, never changed in place.
 */
function createMemoryMessageRepo() {
  let rows = [];
  let nextId = 1;

  async function insertIfNew(payload, rawBody = payload) {
    const existing = rows.find((row) => row.message_id === payload.message_id);
    if (existing) return { message: existing, created: false };
    const now = new Date().toISOString();
    const row = Object.freeze({
      id: nextId,
      message_id: payload.message_id,
      sender_phone: payload.sender_phone,
      customer_name: payload.customer_name,
      message_text: payload.message_text,
      sent_at: payload.timestamp,
      raw_payload: rawBody,
      ...NEW_ROW_DEFAULTS,
      created_at: now,
      updated_at: now,
    });
    nextId += 1;
    rows = [...rows, row];
    return { message: row, created: true };
  }

  async function findById(id) {
    return rows.find((row) => row.id === Number(id)) ?? null;
  }

  // Same shape as the Postgres list and update results: no raw_payload.
  const withoutRaw = ({ raw_payload: _raw, ...rest }) => rest;

  async function list({ urgency, limit = 100 } = {}) {
    return rows
      .filter((row) => !urgency || row.urgency === urgency)
      // Newest customer message first, like the Postgres ORDER BY sent_at DESC, id DESC.
      .toSorted((a, b) => new Date(b.sent_at) - new Date(a.sent_at) || b.id - a.id)
      .slice(0, limit)
      .map(withoutRaw);
  }

  function runUpdate(id, patch, { keepOverriddenCategory = false } = {}) {
    const current = rows.find((row) => row.id === Number(id));
    if (!current) return null;
    const allowed = Object.fromEntries(Object.entries(patch).filter(([key]) => UPDATABLE_COLUMNS.includes(key)));
    const keepCategory = keepOverriddenCategory && current.category_overridden;
    const updated = Object.freeze({
      ...current,
      ...allowed,
      ...(keepCategory ? { category: current.category } : {}),
      updated_at: new Date().toISOString(),
    });
    rows = rows.map((row) => (row.id === current.id ? updated : row));
    return withoutRaw(updated);
  }

  const update = async (id, patch) => runUpdate(id, patch);
  const applyTriage = async (id, patch) => runUpdate(id, patch, { keepOverriddenCategory: true });

  async function findUnfinished(before = new Date()) {
    return rows.filter((row) => [row.triage_status, row.notion_status, row.whatsapp_status].includes('pending')
      && new Date(row.updated_at) <= before);
  }

  async function findNeedingRetriage({ limit = 20 } = {}) {
    return rows.filter((row) => row.triage_source === 'fallback' || row.triage_status === 'failed').slice(0, limit);
  }

  async function metrics() {
    const counts = rows.reduce((acc, row) => {
      if (!row.category) return acc;
      return { ...acc, [row.category]: (acc[row.category] ?? 0) + 1 };
    }, {});
    return {
      total: rows.length,
      escalated: rows.filter((row) => ESCALATION_URGENCIES.includes(row.urgency)).length,
      sync_failed: rows.filter((row) => row.notion_status === 'failed' || row.whatsapp_status === 'failed').length,
      by_category: Object.entries(counts)
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count),
    };
  }

  return Object.freeze({
    migrate: async () => {},
    insertIfNew,
    findById,
    findUnfinished,
    findNeedingRetriage,
    list,
    update,
    applyTriage,
    metrics,
    ping: async () => {},
    close: async () => {},
  });
}

module.exports = { createMemoryMessageRepo };
