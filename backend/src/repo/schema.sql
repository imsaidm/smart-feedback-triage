CREATE TABLE IF NOT EXISTS messages (
  id                  SERIAL PRIMARY KEY,
  message_id          TEXT NOT NULL UNIQUE,
  sender_phone        TEXT NOT NULL,
  customer_name       TEXT NOT NULL,
  message_text        TEXT NOT NULL,
  sent_at             TIMESTAMPTZ NOT NULL,
  raw_payload         JSONB NOT NULL,

  triage_status       TEXT NOT NULL DEFAULT 'pending' CHECK (triage_status IN ('pending', 'done', 'failed')),
  triage_source       TEXT CHECK (triage_source IN ('llm', 'mock', 'fallback')),
  category            TEXT CHECK (category IN ('Bug/Technical Issue', 'Billing', 'Feature Request', 'General Inquiry')),
  category_overridden BOOLEAN NOT NULL DEFAULT FALSE,
  sentiment           TEXT CHECK (sentiment IN ('Positive', 'Neutral', 'Negative')),
  urgency             TEXT CHECK (urgency IN ('Low', 'Medium', 'High', 'Critical')),
  summary             TEXT,

  notion_status       TEXT NOT NULL DEFAULT 'not_required' CHECK (notion_status IN ('not_required', 'pending', 'synced', 'failed')),
  notion_ticket_id    TEXT,
  notion_error        TEXT,
  whatsapp_status     TEXT NOT NULL DEFAULT 'not_required' CHECK (whatsapp_status IN ('not_required', 'pending', 'synced', 'failed')),
  whatsapp_message_id TEXT,
  whatsapp_error      TEXT,
  sync_attempts       INTEGER NOT NULL DEFAULT 0,

  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The dashboard lists newest first, optionally filtered by urgency.
CREATE INDEX IF NOT EXISTS idx_messages_urgency_sent_at ON messages (urgency, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_sent_at ON messages (sent_at DESC);
