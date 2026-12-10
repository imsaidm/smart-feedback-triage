const express = require('express');
const { categoryOverrideSchema, validate } = require('../validation');
const { URGENCIES } = require('../constants');

function parseId(raw) {
  const id = Number.parseInt(raw, 10);
  return Number.isInteger(id) && id > 0 && String(id) === String(raw) ? id : null;
}

// raw_payload is kept for audits only; API answers never include it.
const toPublic = (row) => {
  if (!row) return row;
  const { raw_payload: _raw, ...rest } = row;
  return rest;
};

// Wraps async handlers so a thrown error reaches the error middleware.
const asyncRoute = (handler) => (req, res, next) => handler(req, res, next).catch(next);

function createMessagesRouter({ repo, pipeline }) {
  const router = express.Router();

  router.get('/metrics', asyncRoute(async (_req, res) => {
    res.json({ success: true, data: await repo.metrics() });
  }));

  router.get('/messages', asyncRoute(async (req, res) => {
    const { urgency } = req.query;
    if (urgency !== undefined && !URGENCIES.includes(urgency)) {
      return res.status(400).json({ success: false, error: `urgency must be one of: ${URGENCIES.join(', ')}` });
    }
    const rows = await repo.list({ urgency, limit: req.query.limit });
    return res.json({ success: true, data: rows });
  }));

  router.patch('/messages/:id/category', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: 'Invalid id' });
    const result = validate(categoryOverrideSchema, req.body);
    if (!result.ok) return res.status(422).json({ success: false, error: 'Invalid category', details: result.errors });

    const updated = await pipeline.overrideCategory(id, result.data.category);
    if (!updated) return res.status(404).json({ success: false, error: 'Message not found' });
    return res.json({ success: true, data: toPublic(updated) });
  }));

  router.post('/messages/:id/retry-sync', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: 'Invalid id' });

    const { message, error } = await pipeline.retrySync(id);
    if (error === 'not_found') return res.status(404).json({ success: false, error: 'Message not found' });
    if (error === 'not_escalated') {
      return res.status(409).json({ success: false, error: 'Only High/Critical messages are synced to Notion and WhatsApp' });
    }
    return res.json({ success: true, data: toPublic(message) });
  }));

  router.post('/messages/:id/reprocess', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: 'Invalid id' });

    const updated = await pipeline.reprocess(id);
    if (!updated) return res.status(404).json({ success: false, error: 'Message not found' });
    return res.json({ success: true, data: toPublic(updated) });
  }));

  return router;
}

module.exports = { createMessagesRouter, parseId };
