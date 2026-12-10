/**
 * The real Notion and WhatsApp clients, run against a local fake server,
 * plus the full retry path: pipeline -> real client -> HTTP 500/429 -> retry.
 */
const { createNotionClient } = require('../backend/src/integrations/notion');
const { createWhatsAppClient, buildAutoReply } = require('../backend/src/integrations/whatsapp');
const { validPayload, buildSystem, startFakeServer, reply } = require('./helpers');

const triagedMessage = Object.freeze({
  ...validPayload(),
  id: 1,
  category: 'Billing',
  sentiment: 'Negative',
  urgency: 'Critical',
  summary: 'Saldo terpotong dua kali.',
});

const notionConfig = (baseUrl) => ({ notionToken: 'secret_test', notionDatabaseId: 'db-123', notionBaseUrl: baseUrl, timeoutMs: 2000 });
const whatsappConfig = (baseUrl) => ({ whatsappToken: 'wa-token', whatsappPhoneNumberId: '555', whatsappBaseUrl: baseUrl, timeoutMs: 2000 });

describe('real integration clients', () => {
  let fake;
  afterEach(async () => fake?.close());

  test('Notion: creates a page in the incident database with the triage details', async () => {
    fake = await startFakeServer([reply(200, { id: 'page-abc' })]);

    const result = await createNotionClient(notionConfig(fake.baseUrl))(triagedMessage);

    expect(result).toEqual({ ticketId: 'page-abc' });
    const [sent] = fake.requests;
    expect(sent.url).toBe('/v1/pages');
    expect(sent.headers.authorization).toBe('Bearer secret_test');
    expect(sent.headers['notion-version']).toBe('2022-06-28');
    expect(sent.body.parent).toEqual({ database_id: 'db-123' });
    expect(sent.body.properties.Name.title[0].text.content).toBe('[Critical] Billing - Budi Santoso');
    const pageText = sent.body.children.map((block) => block.paragraph.rich_text[0].text.content).join('\n');
    expect(pageText).toContain('Saldo terpotong dua kali.');
    expect(pageText).toContain(triagedMessage.message_text);
    expect(pageText).toContain('+6281234567890');
  });

  test('WhatsApp: sends a text reply to the number without "+"', async () => {
    fake = await startFakeServer([reply(200, { messaging_product: 'whatsapp', messages: [{ id: 'wamid.XYZ' }] })]);

    const result = await createWhatsAppClient(whatsappConfig(fake.baseUrl))(triagedMessage);

    expect(result).toEqual({ providerMessageId: 'wamid.XYZ' });
    const [sent] = fake.requests;
    expect(sent.url).toBe('/555/messages');
    expect(sent.headers.authorization).toBe('Bearer wa-token');
    expect(sent.body).toEqual({
      messaging_product: 'whatsapp',
      to: '6281234567890',
      type: 'text',
      text: { body: buildAutoReply(triagedMessage) },
    });
    expect(sent.body.text.body).toMatch(/^Halo Budi Santoso, /);
  });

  test('WhatsApp: a 200 answer without a message id counts as a failure', async () => {
    fake = await startFakeServer([reply(200, {})]);

    await expect(createWhatsAppClient(whatsappConfig(fake.baseUrl))(triagedMessage)).rejects.toThrow(/no message id/);
  });

  test('pipeline retries real HTTP 500 and 429 answers until the services accept', async () => {
    const notion = await startFakeServer([reply(500, { message: 'down' }), reply(200, { id: 'page-1' })]);
    const whatsapp = await startFakeServer([reply(429, { error: 'slow down' }), reply(200, { messages: [{ id: 'wamid.1' }] })]);
    try {
      const system = buildSystem({
        createIncident: createNotionClient(notionConfig(notion.baseUrl)),
        sendAutoReply: createWhatsAppClient(whatsappConfig(whatsapp.baseUrl)),
      });
      const { message } = await system.repo.insertIfNew(validPayload());

      const result = await system.pipeline.processMessage(message.id);

      expect(result).toMatchObject({
        notion_status: 'synced', notion_ticket_id: 'page-1',
        whatsapp_status: 'synced', whatsapp_message_id: 'wamid.1',
      });
      expect(notion.requests).toHaveLength(2);
      expect(whatsapp.requests).toHaveLength(2);
    } finally {
      await notion.close();
      await whatsapp.close();
    }
  });

  test('a Notion 400 (bad config) is not retried and the error is kept for the dashboard', async () => {
    fake = await startFakeServer([reply(400, { message: 'database_id is invalid' })]);
    const system = buildSystem({ createIncident: createNotionClient(notionConfig(fake.baseUrl)) });
    const { message } = await system.repo.insertIfNew(validPayload());

    const result = await system.pipeline.processMessage(message.id);

    expect(fake.requests).toHaveLength(1);
    expect(result.notion_status).toBe('failed');
    expect(result.notion_error).toMatch(/notion responded 400/);
    expect(result.whatsapp_status).toBe('synced');
  });
});

