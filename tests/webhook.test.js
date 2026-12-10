const request = require('supertest');
const { buildSystem, validPayload, silentLogger } = require('./helpers');
const { createApp } = require('../backend/src/app');

describe('POST /api/webhooks/incoming-message', () => {
  test('accepts a valid payload, stores the raw message and answers 202', async () => {
    const { app, repo } = buildSystem();

    const res = await request(app).post('/api/webhooks/incoming-message').send(validPayload());

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ success: true, duplicate: false, data: { message_id: 'MSG-2026-001' } });
    const stored = await repo.findById(res.body.data.id);
    expect(stored.raw_payload).toEqual(validPayload());
    expect(stored.sender_phone).toBe('+6281234567890');
  });

  test('rejects a payload with a missing field with 422 and says which field', async () => {
    const { app } = buildSystem();
    const { message_text: _omitted, ...withoutText } = validPayload();

    const res = await request(app).post('/api/webhooks/incoming-message').send(withoutText);

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.details.map((d) => d.field)).toContain('message_text');
  });

  test.each([
    ['phone without country code', { sender_phone: '081234567890' }, 'sender_phone'],
    ['empty message', { message_text: '   ' }, 'message_text'],
    ['bad timestamp', { timestamp: 'kemarin sore' }, 'timestamp'],
  ])('rejects %s', async (_label, override, field) => {
    const { app } = buildSystem();

    const res = await request(app).post('/api/webhooks/incoming-message').send(validPayload(override));

    expect(res.status).toBe(422);
    expect(res.body.details.map((d) => d.field)).toContain(field);
  });

  test('accepts a WhatsApp-style number without "+" and stores it in E.164', async () => {
    const { app, repo } = buildSystem();

    const res = await request(app).post('/api/webhooks/incoming-message').send(validPayload({ sender_phone: '6281234567890' }));

    expect(res.status).toBe(202);
    expect((await repo.findById(res.body.data.id)).sender_phone).toBe('+6281234567890');
  });

  test('rejects a body that is not an object, with a clear message', async () => {
    const { app } = buildSystem();

    const res = await request(app).post('/api/webhooks/incoming-message').send([validPayload()]);

    expect(res.status).toBe(422);
    expect(res.body.details[0].field).toBe('(root)');
  });

  test('accepts extra provider fields and keeps the body exactly as received', async () => {
    const { app, repo } = buildSystem();
    const body = validPayload({ message_type: 'text', customer_name: '  Budi Santoso  ' });

    const res = await request(app).post('/api/webhooks/incoming-message').send(body);

    expect(res.status).toBe(202);
    const stored = await repo.findById(res.body.data.id);
    expect(stored.raw_payload).toEqual(body);
    expect(stored.customer_name).toBe('Budi Santoso');
  });

  test('requires the shared secret when WEBHOOK_SECRET is set', async () => {
    const { app } = buildSystem({ webhookSecret: 's3cret' });

    const missing = await request(app).post('/api/webhooks/incoming-message').send(validPayload());
    const wrong = await request(app).post('/api/webhooks/incoming-message').set('X-Webhook-Secret', 'nope').send(validPayload());
    const right = await request(app).post('/api/webhooks/incoming-message').set('X-Webhook-Secret', 's3cret').send(validPayload());

    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(right.status).toBe(202);
  });

  test('answers 400 for a body that is not JSON', async () => {
    const { app } = buildSystem();

    const res = await request(app)
      .post('/api/webhooks/incoming-message')
      .set('Content-Type', 'application/json')
      .send('{"message_id": ');

    expect(res.status).toBe(400);
  });

  test('a repeated message_id is answered 200 and not processed again', async () => {
    const triageMessage = jest.fn(async () => ({
      triage: { category: 'General Inquiry', sentiment: 'Neutral', urgency: 'Low', summary: 'Pertanyaan umum.' },
      source: 'mock',
      problems: [],
    }));
    const { app } = buildSystem({ triageMessage });

    await request(app).post('/api/webhooks/incoming-message').send(validPayload());
    const res = await request(app).post('/api/webhooks/incoming-message').send(validPayload());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(res.status).toBe(200);
    expect(res.body.duplicate).toBe(true);
    expect(triageMessage).toHaveBeenCalledTimes(1);
  });

  test('rate limits a caller that floods the webhook', async () => {
    const { repo, pipeline } = buildSystem();
    const app = createApp({ repo, pipeline, rateLimits: { webhookPerMinute: 2, actionsPerMinute: 2 }, logger: silentLogger });
    const send = (id) => request(app).post('/api/webhooks/incoming-message').send(validPayload({ message_id: id }));

    const statuses = [(await send('A')).status, (await send('B')).status, (await send('C')).status];

    expect(statuses).toEqual([202, 202, 429]);
    // Dashboard reads are not limited.
    expect((await request(app).get('/api/messages')).status).toBe(200);
  });
});
