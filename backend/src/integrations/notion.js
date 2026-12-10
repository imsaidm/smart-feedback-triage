const { fetchJson } = require('./httpError');
const { maybeFailMock } = require('./mockFailure');

// Notion "title" text is limited to 2000 characters per rich-text block.
const NOTION_TEXT_LIMIT = 2000;

function buildIncidentTitle(message) {
  return `[${message.urgency}] ${message.category} - ${message.customer_name}`.slice(0, NOTION_TEXT_LIMIT);
}

function createRealNotionClient(cfg) {
  return async function createIncident(message) {
    const body = await fetchJson(
      'notion',
      'https://api.notion.com/v1/pages',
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
            Name: { title: [{ text: { content: buildIncidentTitle(message) } }] },
          },
          children: [
            {
              object: 'block',
              type: 'paragraph',
              paragraph: { rich_text: [{ text: { content: `${message.summary}\n\nPesan asli: ${message.message_text}`.slice(0, NOTION_TEXT_LIMIT) } }] },
            },
          ],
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

module.exports = { createNotionClient, createMockNotionClient, buildIncidentTitle };
