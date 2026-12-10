const { z } = require('zod');
const { CATEGORIES } = require('./constants');

// E.164 phone number, e.g. +6281234567890
const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

const required = (field) => ({ error: (issue) => (issue.input === undefined ? `${field} is required` : undefined) });

// Providers often add fields (message type, media, etc.). z.looseObject
// accepts them; they are kept in raw_payload but not used.
const incomingMessageSchema = z.looseObject({
  message_id: z.string(required('message_id')).trim().min(1, 'must not be empty').max(100),
  // WhatsApp Cloud API sends numbers without "+" (6281234567890): add it, then require E.164.
  sender_phone: z
    .string(required('sender_phone'))
    .trim()
    .transform((phone) => (/^\d+$/.test(phone) ? `+${phone}` : phone))
    .pipe(z.string().regex(PHONE_PATTERN, 'must be in E.164 format, e.g. +6281234567890')),
  customer_name: z.string(required('customer_name')).trim().min(1, 'must not be empty').max(150),
  message_text: z.string(required('message_text')).trim().min(1, 'must not be empty').max(4000),
  timestamp: z.iso.datetime({ offset: true, error: 'must be an ISO 8601 date-time, e.g. 2026-11-30T10:00:00Z' }),
});

const categoryOverrideSchema = z.strictObject({
  category: z.enum(CATEGORIES, { error: `must be one of: ${CATEGORIES.join(', ')}` }),
});

function formatIssues(error) {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
}

// Returns { ok: true, data } or { ok: false, errors }. Never throws.
function validate(schema, input) {
  const result = schema.safeParse(input);
  return result.success
    ? { ok: true, data: result.data }
    : { ok: false, errors: formatIssues(result.error) };
}

module.exports = {
  incomingMessageSchema,
  categoryOverrideSchema,
  validate,
};
