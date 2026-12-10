const request = require('supertest');
const { withRetry } = require('../backend/src/integrations/retry');
const { buildSystem, validPayload, serverError, flaky, fastRetry } = require('./helpers');

async function storeAndProcess(system, payload = validPayload()) {
  const { message } = await system.repo.insertIfNew(payload);
  return system.pipeline.processMessage(message.id);
}

describe('withRetry', () => {
  test('retries a 429 and succeeds on the third attempt', async () => {
    const task = flaky(2, serverError('notion', 429), 'ok');

    const { result, attempts } = await withRetry(task, fastRetry);

    expect(result).toBe('ok');
    expect(attempts).toBe(3);
  });

  test('does not retry a 400, which will never succeed', async () => {
    const task = jest.fn(async () => { throw serverError('notion', 400); });

    await expect(withRetry(task, fastRetry)).rejects.toMatchObject({ status: 400, attempts: 1 });
    expect(task).toHaveBeenCalledTimes(1);
  });
});

describe('escalation when outside services fail', () => {
  test('a temporary Notion 500 is retried and the ticket is still created', async () => {
    const createIncident = flaky(1, serverError('notion', 500), { ticketId: 'T-1' });
    const system = buildSystem({ createIncident });

    const message = await storeAndProcess(system);

    expect(createIncident).toHaveBeenCalledTimes(2);
    expect(message.notion_status).toBe('synced');
    expect(message.notion_ticket_id).toBe('T-1');
    expect(message.whatsapp_status).toBe('synced');
  });

  test('a Notion outage marks only Notion as failed; WhatsApp still goes out', async () => {
    const createIncident = jest.fn(async () => { throw serverError('notion', 503); });
    const system = buildSystem({ createIncident });

    const message = await storeAndProcess(system);

    expect(message.triage_status).toBe('done');
    expect(message.notion_status).toBe('failed');
    expect(message.notion_error).toMatch(/503/);
    expect(message.whatsapp_status).toBe('synced');
  });

  test('manual retry fixes the failed Notion sync without sending a second WhatsApp reply', async () => {
    const createIncident = flaky(3, serverError('notion', 500), { ticketId: 'T-9' });
    const sendAutoReply = jest.fn(async () => ({ providerMessageId: 'WA-1' }));
    const system = buildSystem({ createIncident, sendAutoReply });
    const failed = await storeAndProcess(system);
    expect(failed.notion_status).toBe('failed');

    const res = await request(system.app).post(`/api/messages/${failed.id}/retry-sync`);

    expect(res.status).toBe(200);
    expect(res.body.data.notion_status).toBe('synced');
    expect(res.body.data.sync_attempts).toBe(2);
    expect(sendAutoReply).toHaveBeenCalledTimes(1);
  });

  test('Low urgency messages are not escalated at all', async () => {
    const createIncident = jest.fn();
    const sendAutoReply = jest.fn();
    const triageMessage = async () => ({
      triage: { category: 'Feature Request', sentiment: 'Positive', urgency: 'Low', summary: 'Minta dark mode.' },
      source: 'mock',
      problems: [],
    });
    const system = buildSystem({ triageMessage, createIncident, sendAutoReply });

    const message = await storeAndProcess(system);

    expect(message.notion_status).toBe('not_required');
    expect(createIncident).not.toHaveBeenCalled();
    expect(sendAutoReply).not.toHaveBeenCalled();
  });

  test('a crash during sync does not mark a good triage as failed', async () => {
    const system = buildSystem();
    const { message } = await system.repo.insertIfNew(validPayload());
    const realUpdate = system.repo.update;
    let calls = 0;
    // Let the triage update through, then make the database fail during sync.
    const flakyRepo = { ...system.repo, update: async (...args) => { calls += 1; if (calls > 1) throw new Error('db down'); return realUpdate(...args); } };
    const { createPipeline } = require('../backend/src/services/pipeline');
    const pipeline = createPipeline({
      repo: flakyRepo,
      triageMessage: async () => ({ triage: { category: 'Billing', sentiment: 'Negative', urgency: 'Critical', summary: 'x.' }, source: 'mock', problems: [] }),
      createIncident: async () => ({ ticketId: 'T' }),
      sendAutoReply: async () => ({ providerMessageId: 'W' }),
      retryOptions: fastRetry,
      logger: { warn() {}, error() {}, info() {} },
    });

    const result = await pipeline.processMessage(message.id);

    expect(result.triage_status).toBe('done');
    expect(result.urgency).toBe('Critical');
  });

  test('a manual category change made while the LLM is working is kept', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const triageMessage = async () => {
      await gate;
      return { triage: { category: 'Bug/Technical Issue', sentiment: 'Negative', urgency: 'Low', summary: 'x.' }, source: 'mock', problems: [] };
    };
    const system = buildSystem({ triageMessage });
    const { message } = await system.repo.insertIfNew(validPayload());

    const processing = system.pipeline.processMessage(message.id);
    await system.pipeline.overrideCategory(message.id, 'Billing');
    release();
    const result = await processing;

    expect(result.category).toBe('Billing');
    expect(result.category_overridden).toBe(true);
  });

  test('"Analisis ulang" re-runs triage after the LLM was down, and escalates', async () => {
    let llmUp = false;
    const triageMessage = async () => (llmUp
      ? { triage: { category: 'Billing', sentiment: 'Negative', urgency: 'Critical', summary: 'Saldo terpotong.' }, source: 'llm', problems: [] }
      : { triage: { category: 'General Inquiry', sentiment: 'Neutral', urgency: 'Medium', summary: 'Cek manual.' }, source: 'fallback', problems: ['down'] });
    const sendAutoReply = jest.fn(async () => ({ providerMessageId: 'W' }));
    const system = buildSystem({ triageMessage, sendAutoReply });
    const first = await storeAndProcess(system);
    expect(first.triage_source).toBe('fallback');
    expect(sendAutoReply).not.toHaveBeenCalled();

    llmUp = true;
    const res = await request(system.app).post(`/api/messages/${first.id}/reprocess`);

    expect(res.body.data).toMatchObject({ triage_source: 'llm', urgency: 'Critical', whatsapp_status: 'synced' });
    expect(sendAutoReply).toHaveBeenCalledTimes(1);
  });

  test('on startup, messages left half-done by a restart are finished', async () => {
    const system = buildSystem();
    await system.repo.insertIfNew(validPayload({ message_id: 'LEFT-1' }));

    const resumed = await system.pipeline.resumeUnfinished();
    const [row] = await system.repo.list();

    expect(resumed).toBe(1);
    expect(row).toMatchObject({ triage_status: 'done', notion_status: 'synced', whatsapp_status: 'synced' });
  });

  test('if triage itself crashes the message is kept and marked failed', async () => {
    const triageMessage = async () => { throw new Error('boom'); };
    const system = buildSystem({ triageMessage });

    const message = await storeAndProcess(system);

    expect(message.triage_status).toBe('failed');
    expect(message.message_text).toBe(validPayload().message_text);
  });
});

describe('dashboard actions', () => {
  test('manual category override keeps urgency and flags the change', async () => {
    const system = buildSystem();
    const message = await storeAndProcess(system);

    const res = await request(system.app).patch(`/api/messages/${message.id}/category`).send({ category: 'Billing' });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ category: 'Billing', category_overridden: true, urgency: 'High' });
  });

  test('rejects a category that is not in the list', async () => {
    const system = buildSystem();
    const message = await storeAndProcess(system);

    const res = await request(system.app).patch(`/api/messages/${message.id}/category`).send({ category: 'Spam' });

    expect(res.status).toBe(422);
  });

  test('metrics count totals, categories and High/Critical tickets', async () => {
    const system = buildSystem();
    await storeAndProcess(system, validPayload({ message_id: 'A' }));
    await storeAndProcess(system, validPayload({ message_id: 'B' }));

    const res = await request(system.app).get('/api/metrics');

    expect(res.body.data).toMatchObject({ total: 2, escalated: 2, by_category: [{ category: 'Bug/Technical Issue', count: 2 }] });
  });

  test('the list can be filtered by urgency and rejects unknown values', async () => {
    const system = buildSystem();
    await storeAndProcess(system);

    const high = await request(system.app).get('/api/messages?urgency=High');
    const low = await request(system.app).get('/api/messages?urgency=Low');
    const bad = await request(system.app).get('/api/messages?urgency=Panic');

    expect(high.body.data).toHaveLength(1);
    expect(low.body.data).toHaveLength(0);
    expect(bad.status).toBe(400);
  });
});

describe('recovery and overlapping runs', () => {
  const critical = { category: 'Billing', sentiment: 'Negative', urgency: 'Critical', summary: 'Saldo terpotong.' };

  test('a crash right after triage leaves a "pending" mark, so the restart still escalates', async () => {
    const system = buildSystem({ triageMessage: async () => ({ triage: critical, source: 'llm', problems: [] }) });
    const { message } = await system.repo.insertIfNew(validPayload());
    // Simulate the process dying after the triage result was saved, before any sync started.
    const dying = require('../backend/src/services/pipeline').createPipeline({
      repo: { ...system.repo, update: async () => { throw new Error('process killed'); } },
      triageMessage: async () => ({ triage: critical, source: 'llm', problems: [] }),
      createIncident: async () => ({ ticketId: 'T' }),
      sendAutoReply: async () => ({ providerMessageId: 'W' }),
      retryOptions: fastRetry,
      logger: { warn() {}, error() {}, info() {} },
    });
    await dying.processMessage(message.id);
    expect(await system.repo.findById(message.id)).toMatchObject({ urgency: 'Critical', notion_status: 'pending', whatsapp_status: 'pending' });

    const resumed = await system.pipeline.resumeUnfinished();

    expect(resumed).toBe(1);
    expect(await system.repo.findById(message.id)).toMatchObject({ notion_status: 'synced', whatsapp_status: 'synced' });
  });

  test('"Analisis ulang" clicked while the message is still being processed does not run triage twice', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const triageMessage = jest.fn(async () => { await gate; return { triage: critical, source: 'llm', problems: [] }; });
    const sendAutoReply = jest.fn(async () => ({ providerMessageId: 'W' }));
    const system = buildSystem({ triageMessage, sendAutoReply });
    const { message } = await system.repo.insertIfNew(validPayload());

    const first = system.pipeline.processMessage(message.id);
    const second = system.pipeline.reprocess(message.id);
    release();
    await Promise.all([first, second]);

    expect(triageMessage).toHaveBeenCalledTimes(1);
    expect(sendAutoReply).toHaveBeenCalledTimes(1);
  });

  test('messages that got the fallback are analysed again automatically once the LLM is back', async () => {
    let llmUp = false;
    const triageMessage = async () => (llmUp
      ? { triage: critical, source: 'llm', problems: [] }
      : { triage: { category: 'General Inquiry', sentiment: 'Neutral', urgency: 'Medium', summary: 'Cek manual.' }, source: 'fallback', problems: ['down'] });
    const system = buildSystem({ triageMessage });
    await storeAndProcess(system);

    expect(await system.pipeline.retryFailedTriage()).toEqual({ checked: 1, recovered: 0 });
    llmUp = true;
    expect(await system.pipeline.retryFailedTriage()).toEqual({ checked: 1, recovered: 1 });

    const [row] = await system.repo.list();
    expect(row).toMatchObject({ urgency: 'Critical', triage_source: 'llm', whatsapp_status: 'synced' });
    expect(await system.pipeline.retryFailedTriage()).toEqual({ checked: 0, recovered: 0 });
  });

  test('a re-analysis that lowers urgency clears a failed sync instead of leaving it counted', async () => {
    let urgency = 'High';
    const triageMessage = async () => ({ triage: { ...critical, urgency }, source: 'llm', problems: [] });
    const system = buildSystem({ triageMessage, createIncident: jest.fn(async () => { throw serverError('notion', 400); }) });
    const first = await storeAndProcess(system);
    expect(first.notion_status).toBe('failed');

    urgency = 'Low';
    const res = await request(system.app).post(`/api/messages/${first.id}/reprocess`);

    expect(res.body.data).toMatchObject({ urgency: 'Low', notion_status: 'not_required', whatsapp_status: 'synced' });
    expect(res.body.data).not.toHaveProperty('raw_payload');
    expect((await request(system.app).get('/api/metrics')).body.data.sync_failed).toBe(0);
  });

  test('restart recovery skips messages that arrived after the server started', async () => {
    const system = buildSystem();
    const bootTime = new Date(Date.now() - 60_000);
    await system.repo.insertIfNew(validPayload());

    expect(await system.pipeline.resumeUnfinished(bootTime)).toBe(0);
  });
});
