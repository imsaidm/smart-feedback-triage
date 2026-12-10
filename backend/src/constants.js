const CATEGORIES = Object.freeze(['Bug/Technical Issue', 'Billing', 'Feature Request', 'General Inquiry']);
const SENTIMENTS = Object.freeze(['Positive', 'Neutral', 'Negative']);
const URGENCIES = Object.freeze(['Low', 'Medium', 'High', 'Critical']);

// Urgency levels that open a Notion incident and send a WhatsApp auto-reply.
const ESCALATION_URGENCIES = Object.freeze(['High', 'Critical']);

const SYNC_STATUS = Object.freeze({
  NOT_REQUIRED: 'not_required',
  PENDING: 'pending',
  SYNCED: 'synced',
  FAILED: 'failed',
});

const TRIAGE_STATUS = Object.freeze({
  PENDING: 'pending',
  DONE: 'done',
  FAILED: 'failed',
});

module.exports = {
  CATEGORIES,
  SENTIMENTS,
  URGENCIES,
  ESCALATION_URGENCIES,
  SYNC_STATUS,
  TRIAGE_STATUS,
};
