CREATE TABLE IF NOT EXISTS messages (
  id                  SERIAL PRIMARY KEY,
  message_id          TEXT NOT NULL UNIQUE,
  sender_phone        TEXT NOT NULL,
  customer_name       TEXT NOT NULL,
  message_text        TEXT NOT NULL,
  sent_at             TIMESTAMPTZ NOT NULL,
  raw_payload         JSONB NOT NULL,

  triage_status       TEXT NOT NULL DEFAULT 'pending',
  triage_source       TEXT,
  category            TEXT,
  category_overridden BOOLEAN NOT NULL DEFAULT FALSE,
  sentiment           TEXT,
  urgency             TEXT,
  summary             TEXT,

  notion_status       TEXT NOT NULL DEFAULT 'not_required',
  notion_ticket_id    TEXT,
  notion_error        TEXT,
  whatsapp_status     TEXT NOT NULL DEFAULT 'not_required',
  whatsapp_message_id TEXT,
  whatsapp_error      TEXT,
  sync_attempts       INTEGER NOT NULL DEFAULT 0,

  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_urgency ON messages (urgency);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages (created_at DESC);
