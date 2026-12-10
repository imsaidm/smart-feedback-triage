const crypto = require('node:crypto');

/**
 * Optional shared-secret check for the webhook. When WEBHOOK_SECRET is set,
 * callers must send the same value in the X-Webhook-Secret header.
 * When it is empty (local demo), every request is let through.
 */
function createWebhookAuth(secret) {
  return function webhookAuth(req, res, next) {
    if (!secret) return next();
    const given = Buffer.from(String(req.get('x-webhook-secret') ?? ''));
    const expected = Buffer.from(secret);
    // timingSafeEqual needs equal lengths; compare lengths first.
    const ok = given.length === expected.length && crypto.timingSafeEqual(given, expected);
    return ok ? next() : res.status(401).json({ success: false, error: 'Invalid webhook secret' });
  };
}

module.exports = { createWebhookAuth };
