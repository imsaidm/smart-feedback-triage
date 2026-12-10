const { ExternalServiceError } = require('./httpError');

const MOCK_FAILURES = Object.freeze([
  { status: 429, message: 'rate limited (simulated)' },
  { status: 500, message: 'internal server error (simulated)' },
  { status: 503, message: 'service unavailable (simulated)' },
]);

/**
 * Throws a random, retryable ExternalServiceError `failureRate` of the time.
 * Lets the demo show retries and the "Retry sync" button without a real API.
 */
function maybeFailMock(service, failureRate, random = Math.random) {
  if (random() >= failureRate) return;
  const failure = MOCK_FAILURES[Math.floor(random() * MOCK_FAILURES.length)] ?? MOCK_FAILURES[0];
  throw new ExternalServiceError(`${service} ${failure.message}`, {
    service,
    status: failure.status,
    retryable: true,
  });
}

module.exports = { maybeFailMock };
