const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { ESCALATION_URGENCIES } = require('../constants');

// Only these columns can be changed through update(). Column names are never
// taken from user input, so building the SET clause from this list is safe.
const UPDATABLE_COLUMNS = Object.freeze([
  'triage_status', 'triage_source', 'category', 'category_overridden', 'sentiment', 'urgency', 'summary',
  'notion_status', 'notion_ticket_id', 'notion_error',
  'whatsapp_status', 'whatsapp_message_id', 'whatsapp_error', 'sync_attempts',
]);

const MAX_LIST_LIMIT = 500;

function createPgMessageRepo(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl, max: 10 });

  async function migrate() {
    const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await pool.query(sql);
  }

  // Inserts the raw message. If the same message_id arrives again (webhook
  // retries are common), the existing row is returned and nothing is reprocessed.
  // `payload` is the validated data; `rawBody` is the request body exactly as received.
  async function insertIfNew(payload, rawBody = payload) {
    const inserted = await pool.query(
      `INSERT INTO messages (message_id, sender_phone, customer_name, message_text, sent_at, raw_payload)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (message_id) DO NOTHING
       RETURNING *`,
      [payload.message_id, payload.sender_phone, payload.customer_name, payload.message_text, payload.timestamp, rawBody]
    );
    if (inserted.rows[0]) return { message: inserted.rows[0], created: true };
    const existing = await pool.query('SELECT * FROM messages WHERE message_id = $1', [payload.message_id]);
    return { message: existing.rows[0], created: false };
  }

  async function findById(id) {
    const { rows } = await pool.query('SELECT * FROM messages WHERE id = $1', [id]);
    return rows[0] ?? null;
  }

  async function list({ urgency, limit = 100 } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), MAX_LIST_LIMIT);
    const { rows } = urgency
      ? await pool.query('SELECT * FROM messages WHERE urgency = $1 ORDER BY created_at DESC LIMIT $2', [urgency, safeLimit])
      : await pool.query('SELECT * FROM messages ORDER BY created_at DESC LIMIT $1', [safeLimit]);
    return rows;
  }

  async function update(id, patch) {
    const entries = Object.entries(patch).filter(([column]) => UPDATABLE_COLUMNS.includes(column));
    if (entries.length === 0) return findById(id);
    const setClause = entries.map(([column], index) => `${column} = $${index + 2}`).join(', ');
    const { rows } = await pool.query(
      `UPDATE messages SET ${setClause}, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id, ...entries.map(([, value]) => value)]
    );
    return rows[0] ?? null;
  }

  // Messages left half-done by a crash or restart (background work is in memory).
  async function findUnfinished() {
    const { rows } = await pool.query(
      `SELECT * FROM messages
       WHERE triage_status = 'pending' OR notion_status = 'pending' OR whatsapp_status = 'pending'
       ORDER BY id`
    );
    return rows;
  }

  async function metrics() {
    const [totals, byCategory] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE urgency = ANY($1))::int AS escalated,
                COUNT(*) FILTER (WHERE notion_status = 'failed' OR whatsapp_status = 'failed')::int AS sync_failed
         FROM messages`,
        [ESCALATION_URGENCIES]
      ),
      pool.query(
        `SELECT category, COUNT(*)::int AS count FROM messages
         WHERE category IS NOT NULL GROUP BY category ORDER BY count DESC`
      ),
    ]);
    return { ...totals.rows[0], by_category: byCategory.rows };
  }

  async function ping() {
    await pool.query('SELECT 1');
  }

  return Object.freeze({ migrate, insertIfNew, findById, findUnfinished, list, update, metrics, ping, close: () => pool.end() });
}

module.exports = { createPgMessageRepo, UPDATABLE_COLUMNS };
