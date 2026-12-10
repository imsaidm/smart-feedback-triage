/**
 * Runs against a real PostgreSQL. Skipped unless TEST_DATABASE_URL is set,
 * so `npm test` still works with no database. CI sets it (see .github/workflows/ci.yml).
 *
 *   docker run -d --name triage-test-db -e POSTGRES_PASSWORD=test -p 55432:5432 postgres:16-alpine
 *   TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/postgres npm test
 *
 * The test drops and recreates the `messages` table: never point it at real data.
 */
const request = require('supertest');
const path = require('node:path');
// pg is a backend dependency; load it from there instead of adding it to the root.
const { Pool } = require(require.resolve('pg', { paths: [path.join(__dirname, '..', 'backend')] }));
const { createPgMessageRepo } = require('../backend/src/repo/pgMessageRepo');
const { createPipeline } = require('../backend/src/services/pipeline');
const { createApp } = require('../backend/src/app');
const { silentLogger, fastRetry, validPayload } = require('./helpers');

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb('PostgreSQL repository (integration)', () => {
  let repo;
  let admin;

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query('DROP TABLE IF EXISTS messages');
    repo = createPgMessageRepo(databaseUrl);
    await repo.migrate();
  });

  beforeEach(async () => {
    await admin.query('TRUNCATE messages RESTART IDENTITY');
  });

  afterAll(async () => {
    await repo?.close();
    await admin?.end();
  });

  test('migration can run twice without errors', async () => {
    await expect(repo.migrate()).resolves.toBeUndefined();
  });

  test('stores the raw body and ignores a repeated message_id', async () => {
    const body = validPayload({ message_type: 'text' });

    const first = await repo.insertIfNew(validPayload(), body);
    const second = await repo.insertIfNew(validPayload(), body);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.message.id).toBe(first.message.id);
    expect(first.message.raw_payload).toEqual(body);
    expect(first.message.triage_status).toBe('pending');
  });

  test('the database rejects values outside the allowed lists', async () => {
    const { message } = await repo.insertIfNew(validPayload());

    await expect(repo.update(message.id, { urgency: 'Super Urgent' })).rejects.toThrow(/check constraint/i);
    await expect(repo.update(message.id, { category: 'Spam' })).rejects.toThrow(/check constraint/i);
  });

  test('update ignores columns that are not on the allow list', async () => {
    const { message } = await repo.insertIfNew(validPayload());

    const updated = await repo.update(message.id, { urgency: 'High', message_text: 'diubah', id: 999 });

    expect(updated.urgency).toBe('High');
    expect(updated.message_text).toBe(validPayload().message_text);
    expect(updated.id).toBe(message.id);
  });

  test('applyTriage keeps a category set by hand, decided inside the UPDATE', async () => {
    const { message } = await repo.insertIfNew(validPayload());
    await repo.update(message.id, { category: 'Billing', category_overridden: true });

    const saved = await repo.applyTriage(message.id, { category: 'General Inquiry', urgency: 'High', triage_status: 'done' });

    expect(saved).toMatchObject({ category: 'Billing', urgency: 'High', triage_status: 'done' });
    expect(saved).not.toHaveProperty('raw_payload');
  });

  test('restart recovery only sees rows last touched before boot', async () => {
    const { message } = await repo.insertIfNew(validPayload());

    expect(await repo.findUnfinished(new Date(Date.now() - 60_000))).toEqual([]);
    expect((await repo.findUnfinished(new Date(Date.now() + 60_000))).map((row) => row.id)).toEqual([message.id]);
  });

  test('list orders by when the customer sent the message, not when it arrived', async () => {
    await repo.insertIfNew(validPayload({ message_id: 'LATE', timestamp: '2026-12-11T08:30:00+07:00' }));
    await repo.insertIfNew(validPayload({ message_id: 'EARLY', timestamp: '2026-12-11T08:10:00+07:00' }));
    await repo.insertIfNew(validPayload({ message_id: 'MIDDLE', timestamp: '2026-12-11T08:20:00+07:00' }));

    expect((await repo.list()).map((row) => row.message_id)).toEqual(['LATE', 'MIDDLE', 'EARLY']);
  });

  test('list filters by urgency, newest first, without raw_payload', async () => {
    const a = await repo.insertIfNew(validPayload({ message_id: 'A' }));
    const b = await repo.insertIfNew(validPayload({ message_id: 'B' }));
    await repo.update(a.message.id, { urgency: 'High' });
    await repo.update(b.message.id, { urgency: 'High' });

    const rows = await repo.list({ urgency: 'High' });

    expect(rows.map((row) => row.message_id)).toEqual(['B', 'A']);
    expect(rows[0]).not.toHaveProperty('raw_payload');
    expect(await repo.list({ urgency: 'Low' })).toEqual([]);
  });

  test('metrics count totals, escalations, failed syncs and categories', async () => {
    const a = await repo.insertIfNew(validPayload({ message_id: 'A' }));
    const b = await repo.insertIfNew(validPayload({ message_id: 'B' }));
    await repo.insertIfNew(validPayload({ message_id: 'C' }));
    await repo.update(a.message.id, { category: 'Billing', urgency: 'Critical', notion_status: 'failed' });
    await repo.update(b.message.id, { category: 'Billing', urgency: 'Low' });

    const metrics = await repo.metrics();

    expect(metrics).toEqual({ total: 3, escalated: 1, sync_failed: 1, by_category: [{ category: 'Billing', count: 2 }] });
  });

  test('webhook to synced incident, end to end on PostgreSQL', async () => {
    const pipeline = createPipeline({
      repo,
      triageMessage: async () => ({
        triage: { category: 'Billing', sentiment: 'Negative', urgency: 'Critical', summary: 'Saldo terpotong dua kali.' },
        source: 'llm',
        problems: [],
      }),
      createIncident: async () => ({ ticketId: 'NOTION-1' }),
      sendAutoReply: async () => ({ providerMessageId: 'WA-1' }),
      retryOptions: fastRetry,
      logger: silentLogger,
    });
    const app = createApp({ repo, pipeline, logger: silentLogger });

    const res = await request(app).post('/api/webhooks/incoming-message').send(validPayload());
    expect(res.status).toBe(202);
    // The webhook processes in the background; wait for it to finish.
    let done = null;
    for (let i = 0; i < 50 && done?.whatsapp_status !== 'synced'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      done = await repo.findById(res.body.data.id);
    }

    expect(done).toMatchObject({
      triage_status: 'done', urgency: 'Critical',
      notion_status: 'synced', notion_ticket_id: 'NOTION-1',
      whatsapp_status: 'synced', whatsapp_message_id: 'WA-1', sync_attempts: 1,
    });
    expect(await repo.findUnfinished()).toEqual([]);
  });
});
