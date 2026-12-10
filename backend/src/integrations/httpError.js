// Error type shared by the LLM client and the integrations, so the retry
// logic can decide what is worth retrying.
class ExternalServiceError extends Error {
  /**
   * @param {string} message
   * @param {{ service: string, status?: number, retryable: boolean, cause?: unknown }} details
   */
  constructor(message, { service, status, retryable, cause }) {
    super(message);
    this.name = 'ExternalServiceError';
    this.service = service;
    this.status = status ?? null;
    this.retryable = retryable;
    if (cause) this.cause = cause;
  }
}

// 408 timeout, 429 rate limit and 5xx are temporary; other 4xx are not.
function isRetryableStatus(status) {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

/**
 * fetch with a hard timeout. Throws ExternalServiceError on timeout,
 * network failure or a non-2xx response.
 */
async function fetchJson(service, url, options, timeoutMs) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw new ExternalServiceError(
      timedOut ? `${service} timed out after ${timeoutMs}ms` : `${service} network error: ${error?.message}`,
      { service, retryable: true, cause: error }
    );
  }

  const text = await response.text();
  if (!response.ok) {
    throw new ExternalServiceError(`${service} responded ${response.status}`, {
      service,
      status: response.status,
      retryable: isRetryableStatus(response.status),
    });
  }

  try {
    return text ? JSON.parse(text) : {};
  } catch (error) {
    throw new ExternalServiceError(`${service} returned invalid JSON`, { service, retryable: false, cause: error });
  }
}

module.exports = { ExternalServiceError, isRetryableStatus, fetchJson };
