const { z } = require('zod');
const { CATEGORIES } = require('./constants');

// E.164 phone number, e.g. +6281234567890
const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

const incomingMessageSchema = z
  .object({
    message_id: z.string().trim().min(1).max(100),
    sender_phone: z.string().trim().regex(PHONE_PATTERN, 'must be in E.164 format, e.g. +6281234567890'),
    customer_name: z.string().trim().min(1).max(150),
    message_text: z.string().trim().min(1).max(4000),
    timestamp: z.string().datetime({ offset: true }),
  })
  // Providers often add fields (message type, media, etc.). Accept them; they
  // are kept in raw_payload but not used.
  .passthrough();

const categoryOverrideSchema = z
  .object({
    category: z.enum(CATEGORIES),
  })
  .strict();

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
