const { fetchJson } = require('./httpError');
const { maybeFailMock } = require('./mockFailure');

// Notion "title" text is limited to 2000 characters per rich-text block.
const NOTION_TEXT_LIMIT = 2000;

function buildIncidentTitle(message) {
  return `[${message.urgency}] ${message.category} - ${message.customer_name}`.slice(0, NOTION_TEXT_LIMIT);
}

function paragraph(text) {
  return {
    object: 'block',
    type: 'paragraph',
    paragraph: { rich_text: [{ text: { content: text.slice(0, NOTION_TEXT_LIMIT) } }] },
  };
}

// Page body: everything the on-call person needs without opening the dashboard.
function buildIncidentBlocks(message) {
  return [
    paragraph(`Ringkasan AI: ${message.summary}`),
    paragraph(`Kategori: ${message.category} | Urgensi: ${message.urgency} | Sentimen: ${message.sentiment}`),
    paragraph(`Pelanggan: ${message.customer_name} (${message.sender_phone})`),
    paragraph(`Pesan asli: ${message.message_text}`),
    paragraph(`Message ID: ${message.message_id}`),
  ];
}

function createRealNotionClient(cfg) {
  const baseUrl = (cfg.notionBaseUrl || 'https://api.notion.com').replace(/\/$/, '');
  return async function createIncident(message) {
    const body = await fetchJson(
      'notion',
      `${baseUrl}/v1/pages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.notionToken}`,
          'Notion-Version': '2022-06-28',
        },
        body: JSON.stringify({
          parent: { database_id: cfg.notionDatabaseId },
          properties: {
            // The database needs a title column called "Name" (Notion's default).
            Name: { title: [{ text: { content: buildIncidentTitle(message) } }] },
          },
          children: buildIncidentBlocks(message),
        }),
      },
      cfg.timeoutMs
    );
    return { ticketId: body.id };
  };
}

function createMockNotionClient(cfg, random = Math.random) {
  return async function createIncident(message) {
    maybeFailMock('notion', cfg.mockFailureRate, random);
    return { ticketId: `NOTION-MOCK-${message.message_id}` };
  };
}

/**
 * Returns createIncident(message) => { ticketId }.
 * Uses the real Notion API when NOTION_TOKEN and NOTION_DATABASE_ID are set.
 */
function createNotionClient(cfg) {
  const isReal = Boolean(cfg.notionToken && cfg.notionDatabaseId);
  return isReal ? createRealNotionClient(cfg) : createMockNotionClient(cfg);
}

module.exports = { createNotionClient, createMockNotionClient, buildIncidentTitle, buildIncidentBlocks };
