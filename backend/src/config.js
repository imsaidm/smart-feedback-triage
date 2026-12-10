// Every setting comes from environment variables, with defaults that work locally.
function readInt(name, fallback) {
  const raw = process.env[name];
  const value = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(value) ? value : fallback;
}

function readFloat(name, fallback) {
  const raw = process.env[name];
  const value = Number.parseFloat(raw ?? '');
  return Number.isFinite(value) ? value : fallback;
}

const config = Object.freeze({
  port: readInt('PORT', 4000),
  databaseUrl: process.env.DATABASE_URL || 'postgres://triage:triage@localhost:5432/triage',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  // Empty = webhook open (local demo). Set it in any shared environment.
  webhookSecret: process.env.WEBHOOK_SECRET || '',

  llm: Object.freeze({
    // Leave LLM_API_KEY empty to use the built-in rule-based mock.
    apiKey: process.env.LLM_API_KEY || '',
    baseUrl: process.env.LLM_BASE_URL || 'https://api.openai.com/v1',
    model: process.env.LLM_MODEL || 'gpt-4o-mini',
    timeoutMs: readInt('LLM_TIMEOUT_MS', 15000),
  }),

  integrations: Object.freeze({
    timeoutMs: readInt('INTEGRATION_TIMEOUT_MS', 5000),
    maxAttempts: readInt('INTEGRATION_MAX_ATTEMPTS', 3),
    baseDelayMs: readInt('INTEGRATION_BASE_DELAY_MS', 300),
    // Mock only: share of calls that fail on purpose, so the retry and the
    // dashboard "Retry sync" button can be demoed. 0 = never fail.
    mockFailureRate: readFloat('MOCK_FAILURE_RATE', 0.2),
    notionToken: process.env.NOTION_TOKEN || '',
    notionDatabaseId: process.env.NOTION_DATABASE_ID || '',
    whatsappToken: process.env.WHATSAPP_TOKEN || '',
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  }),
});

module.exports = config;
