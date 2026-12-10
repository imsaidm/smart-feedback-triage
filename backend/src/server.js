const config = require('./config');
const { createApp } = require('./app');
const { createPgMessageRepo } = require('./repo/pgMessageRepo');
const { createPipeline } = require('./services/pipeline');
const { createTriageService } = require('./triage/llmClient');
const { createNotionClient } = require('./integrations/notion');
const { createWhatsAppClient } = require('./integrations/whatsapp');
const { sleep } = require('./integrations/retry');

const MIGRATION_ATTEMPTS = 10;

// Postgres may still be starting when the container boots, so wait for it.
async function migrateWithWait(repo) {
  for (let attempt = 1; attempt <= MIGRATION_ATTEMPTS; attempt += 1) {
    try {
      await repo.migrate();
      return;
    } catch (error) {
      if (attempt === MIGRATION_ATTEMPTS) throw error;
      console.warn(`[server] database not ready (${error.message}), retry ${attempt}/${MIGRATION_ATTEMPTS}`);
      await sleep(2000);
    }
  }
}

// Refuse unsafe production setups instead of only warning about them.
function checkConfig() {
  const sendsRealWhatsApp = Boolean(config.integrations.whatsappToken && config.integrations.whatsappPhoneNumberId);
  if (sendsRealWhatsApp && !config.webhookSecret) {
    throw new Error('WEBHOOK_SECRET must be set when the real WhatsApp API is used: otherwise anyone could make the bot message any number');
  }
  if (!config.webhookSecret) console.warn('[server] WEBHOOK_SECRET is empty: the webhook accepts any caller (fine for a local demo only)');
}

async function main() {
  checkConfig();
  const bootTime = new Date();
  const repo = createPgMessageRepo(config.databaseUrl);
  await migrateWithWait(repo);

  const retryOptions = {
    maxAttempts: config.integrations.maxAttempts,
    baseDelayMs: config.integrations.baseDelayMs,
  };

  const pipeline = createPipeline({
    repo,
    triageMessage: createTriageService({ llmConfig: config.llm, retryOptions }),
    createIncident: createNotionClient(config.integrations),
    sendAutoReply: createWhatsAppClient(config.integrations),
    retryOptions,
  });

  const app = createApp({
    repo,
    pipeline,
    corsOrigin: config.corsOrigin,
    webhookSecret: config.webhookSecret,
    rateLimits: config.rateLimits,
  });
  const server = app.listen(config.port, () => {
    const mode = config.llm.apiKey ? `LLM (${config.llm.model})` : 'mock triage (no LLM_API_KEY)';
    console.info(`[server] listening on :${config.port}, using ${mode}`);
  });

  // Background work lives in memory, so finish anything a restart cut off.
  pipeline
    .resumeUnfinished(bootTime)
    .then((count) => count && console.info(`[server] resumed ${count} unfinished message(s)`))
    .catch((error) => console.error('[server] resuming unfinished messages failed', error));

  // If the LLM was down, messages got a "Medium" fallback. Try them again
  // regularly so a Critical complaint is escalated once the LLM is back.
  const retryTimer = config.llm.retryIntervalMs > 0
    ? setInterval(() => {
      pipeline
        .retryFailedTriage()
        .then(({ checked, recovered }) => checked && console.info(`[server] re-triage: ${recovered}/${checked} recovered`))
        .catch((error) => console.error('[server] re-triage failed', error));
    }, config.llm.retryIntervalMs)
    : null;

  const shutdown = () => {
    if (retryTimer) clearInterval(retryTimer);
    server.close(() => repo.close().finally(() => process.exit(0)));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error('[server] failed to start', error);
  process.exit(1);
});
