const { ESCALATION_URGENCIES, SYNC_STATUS, TRIAGE_STATUS } = require('../constants');
const { withRetry } = require('../integrations/retry');

function errorText(error) {
  const status = error?.status ? ` (HTTP ${error.status})` : '';
  return `${error?.message ?? 'unknown error'}${status}`.slice(0, 500);
}

function needsEscalation(message) {
  return ESCALATION_URGENCIES.includes(message.urgency);
}

/**
 * The message workflow: triage -> save -> escalate (Notion + WhatsApp).
 * All outside services are passed in, so tests can swap them for fakes.
 */
function createPipeline({ repo, triageMessage, createIncident, sendAutoReply, retryOptions, logger = console }) {
  // Stops two sync runs for the same message at the same time (for example a
  // double click on "Retry sync"), which could send the customer two replies.
  const syncInProgress = new Set();

  // Runs one integration with retries. A step that already succeeded is
  // skipped, so retrying never sends a second WhatsApp reply or a second ticket.
  async function runStep(message, { statusField, errorField, idField, call, pickId }) {
    if (message[statusField] === SYNC_STATUS.SYNCED) return {};
    try {
      const { result } = await withRetry(() => call(message), retryOptions);
      return { [statusField]: SYNC_STATUS.SYNCED, [errorField]: null, [idField]: pickId(result) };
    } catch (error) {
      logger.warn(`[sync] ${statusField} failed for ${message.message_id} after ${error.attempts ?? '?'} attempt(s): ${error.message}`);
      return { [statusField]: SYNC_STATUS.FAILED, [errorField]: errorText(error) };
    }
  }

  async function syncIntegrations(message) {
    if (syncInProgress.has(message.id)) return message;
    syncInProgress.add(message.id);
    try {
      const marked = await repo.update(message.id, {
        notion_status: message.notion_status === SYNC_STATUS.SYNCED ? SYNC_STATUS.SYNCED : SYNC_STATUS.PENDING,
        whatsapp_status: message.whatsapp_status === SYNC_STATUS.SYNCED ? SYNC_STATUS.SYNCED : SYNC_STATUS.PENDING,
        sync_attempts: message.sync_attempts + 1,
      });

      // Notion and WhatsApp do not depend on each other: run them together
      // so one slow service does not hold up the other.
      const [notionPatch, whatsappPatch] = await Promise.all([
        runStep(marked, {
          statusField: 'notion_status', errorField: 'notion_error', idField: 'notion_ticket_id',
          call: createIncident, pickId: (r) => r.ticketId,
        }),
        runStep(marked, {
          statusField: 'whatsapp_status', errorField: 'whatsapp_error', idField: 'whatsapp_message_id',
          call: sendAutoReply, pickId: (r) => r.providerMessageId,
        }),
      ]);
      return await repo.update(message.id, { ...notionPatch, ...whatsappPatch });
    } finally {
      syncInProgress.delete(message.id);
    }
  }

  async function runTriage(message) {
    try {
      const { triage, source } = await triageMessage(message.message_text);
      // Re-read: someone may have changed the category by hand while the LLM was working.
      const latest = (await repo.findById(message.id)) ?? message;
      const patch = latest.category_overridden ? { ...triage, category: latest.category } : triage;
      return await repo.update(message.id, { ...patch, triage_source: source, triage_status: TRIAGE_STATUS.DONE });
    } catch (error) {
      logger.error(`[pipeline] triage of ${message.message_id} failed: ${error.message}`);
      return repo.update(message.id, { triage_status: TRIAGE_STATUS.FAILED });
    }
  }

  /**
   * Triage a stored message, then escalate it if urgency is High/Critical.
   * A sync problem never marks the triage as failed: the two are tracked apart.
   */
  async function processMessage(id) {
    const message = await repo.findById(id);
    if (!message) return null;
    const triaged = await runTriage(message);
    if (!triaged || triaged.triage_status !== TRIAGE_STATUS.DONE || !needsEscalation(triaged)) return triaged;
    try {
      return await syncIntegrations(triaged);
    } catch (error) {
      logger.error(`[pipeline] sync of ${message.message_id} failed: ${error.message}`);
      return repo.findById(id);
    }
  }

  /** Manual "Retry sync" from the dashboard. Also unsticks rows left "pending" by a crash. */
  async function retrySync(id) {
    const message = await repo.findById(id);
    if (!message) return { error: 'not_found' };
    if (!needsEscalation(message)) return { error: 'not_escalated' };
    const failedOrPending = [message.notion_status, message.whatsapp_status].some((s) => s !== SYNC_STATUS.SYNCED);
    if (!failedOrPending) return { message };
    return { message: await syncIntegrations(message) };
  }

  /**
   * Manual "Analisis ulang": runs triage again, for messages where the LLM
   * failed or answered badly. Escalates if the new urgency is High/Critical.
   */
  async function reprocess(id) {
    const message = await repo.findById(id);
    if (!message) return null;
    return processMessage(id);
  }

  /** Called at startup: finish messages a crash or restart left half-done. */
  async function resumeUnfinished() {
    const unfinished = await repo.findUnfinished();
    for (const message of unfinished) {
      if (message.triage_status === TRIAGE_STATUS.PENDING) {
        await processMessage(message.id);
      } else if (needsEscalation(message)) {
        await syncIntegrations(message).catch((error) => logger.error(`[pipeline] resume sync failed: ${error.message}`));
      }
    }
    return unfinished.length;
  }

  /** Manual category change from the dashboard. Urgency is not touched. */
  async function overrideCategory(id, category) {
    const message = await repo.findById(id);
    if (!message) return null;
    return repo.update(id, { category, category_overridden: true });
  }

  return Object.freeze({ processMessage, retrySync, reprocess, resumeUnfinished, overrideCategory, syncIntegrations });
}

module.exports = { createPipeline, needsEscalation };
