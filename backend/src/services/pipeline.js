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
 * Sync statuses that go with a triage result. They are saved in the same
 * UPDATE as the result: if the process dies right after, a High/Critical
 * message is already marked "pending" and gets picked up on restart.
 * A step that already succeeded stays "synced".
 */
function syncStatusesFor(urgency, current) {
  const target = ESCALATION_URGENCIES.includes(urgency) ? SYNC_STATUS.PENDING : SYNC_STATUS.NOT_REQUIRED;
  const keepSynced = (status) => (status === SYNC_STATUS.SYNCED ? SYNC_STATUS.SYNCED : target);
  return { notion_status: keepSynced(current.notion_status), whatsapp_status: keepSynced(current.whatsapp_status) };
}

/**
 * The message workflow: triage -> save -> escalate (Notion + WhatsApp).
 * All outside services are passed in, so tests can swap them for fakes.
 *
 * The in-memory locks below make one backend instance safe against double
 * clicks and overlapping runs. Several instances would need a real job queue
 * (see README).
 */
function createPipeline({ repo, triageMessage, createIncident, sendAutoReply, retryOptions, logger = console }) {
  const triageInProgress = new Set();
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
    if (syncInProgress.has(message.id)) return repo.findById(message.id);
    syncInProgress.add(message.id);
    try {
      const marked = await repo.update(message.id, {
        ...syncStatusesFor(message.urgency, message),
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
      // applyTriage keeps a category an operator already chose by hand.
      return await repo.applyTriage(message.id, {
        ...triage,
        triage_source: source,
        triage_status: TRIAGE_STATUS.DONE,
        ...syncStatusesFor(triage.urgency, message),
      });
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
    if (triageInProgress.has(id)) return repo.findById(id);
    triageInProgress.add(id);
    try {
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
    } finally {
      triageInProgress.delete(id);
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
  const reprocess = (id) => processMessage(id);

  /** Called at startup: finish messages a crash or restart left half-done. */
  async function resumeUnfinished(before = new Date()) {
    const unfinished = await repo.findUnfinished(before);
    for (const message of unfinished) {
      if (message.triage_status === TRIAGE_STATUS.PENDING) {
        await processMessage(message.id);
      } else if (needsEscalation(message)) {
        await syncIntegrations(message).catch((error) => logger.error(`[pipeline] resume sync failed: ${error.message}`));
      }
    }
    return unfinished.length;
  }

  /**
   * Called on a timer: analyse again the recent messages that got the
   * fallback because the LLM was down, so a Critical message is not left
   * at "Medium" once the LLM is back.
   */
  async function retryFailedTriage() {
    const candidates = await repo.findNeedingRetriage();
    let recovered = 0;
    for (const message of candidates) {
      const result = await processMessage(message.id);
      if (result?.triage_status === TRIAGE_STATUS.DONE && result.triage_source !== 'fallback') recovered += 1;
    }
    return { checked: candidates.length, recovered };
  }

  /** Manual category change from the dashboard. Urgency is not touched. */
  async function overrideCategory(id, category) {
    const message = await repo.findById(id);
    if (!message) return null;
    return repo.update(id, { category, category_overridden: true });
  }

  return Object.freeze({
    processMessage, retrySync, reprocess, resumeUnfinished, retryFailedTriage, overrideCategory, syncIntegrations,
  });
}

module.exports = { createPipeline, needsEscalation };
