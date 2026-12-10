const express = require('express');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const { createWebhookRouter } = require('./routes/webhooks');
const { createMessagesRouter } = require('./routes/messages');
const { createWebhookAuth } = require('./webhookAuth');

const DEFAULT_RATE_LIMITS = Object.freeze({ webhookPerMinute: 300, actionsPerMinute: 60 });

function limiter(perMinute) {
  return rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests, try again in a minute' },
  });
}

/**
 * Builds the Express app from its dependencies. Nothing here opens a
 * database or network connection, so tests can pass in fakes.
 */
function createApp({
  repo,
  pipeline,
  corsOrigin = '*',
  webhookSecret = '',
  rateLimits = DEFAULT_RATE_LIMITS,
  logger = console,
}) {
  const app = express();

  app.disable('x-powered-by');
  // Trust X-Forwarded-For only from private addresses (the nginx container),
  // so rate limits count the real client, and outside callers cannot fake it.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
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

  app.use(
    '/api/webhooks',
    limiter(rateLimits.webhookPerMinute),
    createWebhookAuth(webhookSecret),
    createWebhookRouter({ repo, pipeline, logger })
  );
  // Reads are polled by the dashboard every 5 s; only actions that call the
  // LLM or outside services (override, retry, reprocess) are limited.
  const actionsLimiter = limiter(rateLimits.actionsPerMinute);
  app.use('/api/messages/:id', (req, res, next) => (req.method === 'GET' ? next() : actionsLimiter(req, res, next)));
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

module.exports = { createApp, DEFAULT_RATE_LIMITS };
