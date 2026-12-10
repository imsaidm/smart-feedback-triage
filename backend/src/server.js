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

async function main() {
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

  const app = createApp({ repo, pipeline, corsOrigin: config.corsOrigin, webhookSecret: config.webhookSecret });
  const server = app.listen(config.port, () => {
    const mode = config.llm.apiKey ? `LLM (${config.llm.model})` : 'mock triage (no LLM_API_KEY)';
    console.info(`[server] listening on :${config.port}, using ${mode}`);
  });

  // Background work lives in memory, so finish anything a restart cut off.
  pipeline
    .resumeUnfinished()
    .then((count) => count && console.info(`[server] resumed ${count} unfinished message(s)`))
    .catch((error) => console.error('[server] resuming unfinished messages failed', error));

  const shutdown = () => {
    server.close(() => repo.close().finally(() => process.exit(0)));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error('[server] failed to start', error);
  process.exit(1);
});
