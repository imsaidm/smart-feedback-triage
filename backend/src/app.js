const express = require('express');
const cors = require('cors');
const { createWebhookRouter } = require('./routes/webhooks');
const { createMessagesRouter } = require('./routes/messages');
const { createWebhookAuth } = require('./webhookAuth');

/**
 * Builds the Express app from its dependencies. Nothing here opens a
 * database or network connection, so tests can pass in fakes.
 */
function createApp({ repo, pipeline, corsOrigin = '*', webhookSecret = '', logger = console }) {
  const app = express();

  app.disable('x-powered-by');
  app.use(cors({ origin: corsOrigin }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', async (_req, res) => {
    try {
      await repo.ping();
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'database unavailable' });
    }
  });

  app.use('/api/webhooks', createWebhookAuth(webhookSecret), createWebhookRouter({ repo, pipeline, logger }));
  app.use('/api', createMessagesRouter({ repo, pipeline }));

  app.use((_req, res) => res.status(404).json({ success: false, error: 'Not found' }));

  // Malformed JSON bodies end up here as a 400; everything else is a 500
  // with a generic message so internals are not leaked to the caller.
  // eslint-disable-next-line no-unused-vars
  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ success: false, error: 'Body is not valid JSON' });
    }
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ success: false, error: 'Payload too large' });
    }
    logger.error('[app] unhandled error', error);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };
