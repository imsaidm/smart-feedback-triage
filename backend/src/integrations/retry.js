const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `task` up to `maxAttempts` times with exponential backoff and jitter.
 * Only errors with `retryable === true` (timeout, 429, 5xx) are retried;
 * anything else fails at once. The last error is re-thrown with the
 * attempt count attached.
 *
 * @template T
 * @param {(attempt: number) => Promise<T>} task
 * @param {{ maxAttempts?: number, baseDelayMs?: number, sleepFn?: (ms: number) => Promise<void> }} [options]
 * @returns {Promise<{ result: T, attempts: number }>}
 */
async function withRetry(task, { maxAttempts = 3, baseDelayMs = 300, sleepFn = sleep } = {}) {
  let lastError;
  let attemptsMade = 0;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attemptsMade = attempt;
    try {
      const result = await task(attempt);
      return { result, attempts: attempt };
    } catch (error) {
      lastError = error;
      const canRetry = error?.retryable === true && attempt < maxAttempts;
      if (!canRetry) break;
      const jitter = Math.floor(Math.random() * baseDelayMs);
      await sleepFn(baseDelayMs * 2 ** (attempt - 1) + jitter);
    }
  }
  const finalError = lastError instanceof Error ? lastError : new Error(String(lastError));
  finalError.attempts = attemptsMade;
  throw finalError;
}

module.exports = { withRetry, sleep };
