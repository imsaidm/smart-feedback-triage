const express = require('express');
const { incomingMessageSchema, validate } = require('../validation');

/**
 * POST /api/webhooks/incoming-message
 * Validates and stores the raw message, answers 202 right away, then runs
 * triage and escalation in the background. Answering fast matters: WhatsApp
 * and most webhook senders retry if they wait too long, which would create
 * duplicates. A repeated message_id is answered 200 and not processed twice.
 */
function createWebhookRouter({ repo, pipeline, logger = console }) {
  const router = express.Router();

  router.post('/incoming-message', async (req, res, next) => {
    const result = validate(incomingMessageSchema, req.body);
    if (!result.ok) {
      return res.status(422).json({ success: false, error: 'Invalid payload', details: result.errors });
    }

    try {
      const { message, created } = await repo.insertIfNew(result.data, req.body);
      if (!created) {
        return res.status(200).json({ success: true, duplicate: true, data: { id: message.id, message_id: message.message_id } });
      }

      pipeline.processMessage(message.id).catch((error) => {
        logger.error(`[webhook] background processing failed for ${message.message_id}: ${error.message}`);
      });

      return res.status(202).json({ success: true, duplicate: false, data: { id: message.id, message_id: message.message_id } });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = { createWebhookRouter };
