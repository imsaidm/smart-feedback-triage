const { fetchJson, ExternalServiceError } = require('./httpError');
const { maybeFailMock } = require('./mockFailure');

function buildAutoReply(message) {
  return [
    `Halo ${message.customer_name}, terima kasih sudah menghubungi kami.`,
    'Laporan Anda sudah kami terima dan sedang ditangani tim kami sebagai prioritas.',
    `Nomor referensi: ${message.message_id}.`,
  ].join(' ');
}

// WhatsApp Cloud API expects the number without the leading "+".
function toWhatsAppNumber(phone) {
  return phone.replace(/^\+/, '');
}

function createRealWhatsAppClient(cfg) {
  const baseUrl = (cfg.whatsappBaseUrl || 'https://graph.facebook.com/v21.0').replace(/\/$/, '');
  return async function sendAutoReply(message) {
    // A free-form text reply is allowed because the customer wrote to us in
    // the last 24 hours (WhatsApp's customer service window).
    const body = await fetchJson(
      'whatsapp',
      `${baseUrl}/${cfg.whatsappPhoneNumberId}/messages`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.whatsappToken}` },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: toWhatsAppNumber(message.sender_phone),
          type: 'text',
          text: { body: buildAutoReply(message) },
        }),
      },
      cfg.timeoutMs
    );
    const providerMessageId = body?.messages?.[0]?.id;
    // A 200 without a message id means WhatsApp did not accept the message.
    if (!providerMessageId) {
      throw new ExternalServiceError('whatsapp response has no message id', { service: 'whatsapp', retryable: false });
    }
    return { providerMessageId };
  };
}

function createMockWhatsAppClient(cfg, random = Math.random) {
  return async function sendAutoReply(message) {
    maybeFailMock('whatsapp', cfg.mockFailureRate, random);
    return { providerMessageId: `WA-MOCK-${message.message_id}` };
  };
}

/**
 * Returns sendAutoReply(message) => { providerMessageId }.
 * Uses the WhatsApp Cloud API when WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set.
 */
function createWhatsAppClient(cfg) {
  const isReal = Boolean(cfg.whatsappToken && cfg.whatsappPhoneNumberId);
  return isReal ? createRealWhatsAppClient(cfg) : createMockWhatsAppClient(cfg);
}

module.exports = { createWhatsAppClient, createMockWhatsAppClient, buildAutoReply, toWhatsAppNumber };
