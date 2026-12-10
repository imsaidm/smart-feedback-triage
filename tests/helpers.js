const { createMemoryMessageRepo } = require('../backend/src/repo/memoryMessageRepo');
const { createPipeline } = require('../backend/src/services/pipeline');
const { createApp } = require('../backend/src/app');
const { ExternalServiceError } = require('../backend/src/integrations/httpError');

const silentLogger = Object.freeze({ info() {}, warn() {}, error() {} });

// No real waiting between retries in tests.
const fastRetry = Object.freeze({ maxAttempts: 3, baseDelayMs: 1, sleepFn: async () => {} });

function validPayload(overrides = {}) {
  return {
    message_id: 'MSG-2026-001',
    sender_phone: '+6281234567890',
    customer_name: 'Budi Santoso',
    message_text: 'Aplikasi selalu force close saat saya klik tombol bayar!',
    timestamp: '2026-11-30T10:00:00Z',
    ...overrides,
  };
}

function serverError(service, status = 500) {
  return new ExternalServiceError(`${service} responded ${status}`, { service, status, retryable: status >= 500 || status === 429 });
}

// Returns a jest mock that fails `failures` times with `error`, then succeeds with `value`.
function flaky(failures, error, value) {
  let calls = 0;
  return jest.fn(async () => {
    calls += 1;
    if (calls <= failures) throw error;
    return value;
  });
}

function buildSystem({ triageMessage, createIncident, sendAutoReply, webhookSecret = '' } = {}) {
  const repo = createMemoryMessageRepo();
  const pipeline = createPipeline({
    repo,
    triageMessage: triageMessage ?? (async () => ({
      triage: { category: 'Bug/Technical Issue', sentiment: 'Negative', urgency: 'High', summary: 'Force close saat bayar.' },
      source: 'mock',
      problems: [],
    })),
    createIncident: createIncident ?? jest.fn(async (m) => ({ ticketId: `T-${m.message_id}` })),
    sendAutoReply: sendAutoReply ?? jest.fn(async (m) => ({ providerMessageId: `WA-${m.message_id}` })),
    retryOptions: fastRetry,
    logger: silentLogger,
  });
  const app = createApp({ repo, pipeline, webhookSecret, logger: silentLogger });
  return { repo, pipeline, app };
}

module.exports = { silentLogger, fastRetry, validPayload, serverError, flaky, buildSystem };
