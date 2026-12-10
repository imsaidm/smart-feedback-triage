// Keyword-based stand-in for the LLM, used when LLM_API_KEY is empty.
// It returns the same JSON text shape a real model would, so the result
// still goes through parseTriageOutput like a real answer.

const RULES = Object.freeze({
  // Order matters: the first rule that matches wins. Crash words come first,
  // so "force close saat klik tombol bayar" is a bug, not a billing question.
  category: [
    { value: 'Bug/Technical Issue', words: ['error', 'force close', 'crash', 'bug', 'lemot', 'hang', 'blank', 'tidak bisa dibuka', 'gak bisa dibuka'] },
    { value: 'Billing', words: ['bayar', 'tagihan', 'refund', 'saldo', 'potong', 'invoice', 'billing', 'transfer', 'payment'] },
    { value: 'Bug/Technical Issue', words: ['tidak bisa', 'gak bisa', 'nggak bisa', 'gagal'] },
    { value: 'Feature Request', words: ['fitur', 'tambah', 'saran', 'usul', 'request', 'feature', 'semoga ada'] },
  ],
  negative: ['kecewa', 'marah', 'parah', 'buruk', 'jelek', 'selalu', 'kesal', 'tidak bisa', 'gagal', 'force close', 'error', 'hilang', 'terpotong', 'belum masuk', 'tidak bertambah', 'segera'],
  positive: ['terima kasih', 'makasih', 'mantap', 'bagus', 'puas', 'suka', 'keren'],
  critical: ['tidak bisa bayar', 'saldo terpotong', 'terpotong dua kali', 'uang hilang', 'dipotong dua kali', 'semua user', 'semua pengguna', 'data hilang'],
  high: ['force close', 'crash', 'tombol bayar', 'gagal bayar', 'error', 'selalu', 'tidak bisa'],
});

function includesAny(text, words) {
  return words.some((word) => text.includes(word));
}

function pickCategory(text) {
  const match = RULES.category.find((rule) => includesAny(text, rule.words));
  return match ? match.value : 'General Inquiry';
}

function pickSentiment(text) {
  if (includesAny(text, RULES.negative)) return 'Negative';
  if (includesAny(text, RULES.positive)) return 'Positive';
  return 'Neutral';
}

function pickUrgency(text, category) {
  if (includesAny(text, RULES.critical)) return 'Critical';
  if (includesAny(text, RULES.high)) return 'High';
  if (category === 'Billing' || category === 'Bug/Technical Issue') return 'Medium';
  return 'Low';
}

const SUMMARY_BY_CATEGORY = Object.freeze({
  'Bug/Technical Issue': 'Pelanggan melaporkan kendala teknis pada aplikasi. Tim teknis perlu mereproduksi masalah dan menghubungi pelanggan.',
  Billing: 'Pelanggan menyampaikan masalah pembayaran atau tagihan. Tim billing perlu memeriksa transaksi pelanggan.',
  'Feature Request': 'Pelanggan mengusulkan fitur baru. Teruskan ke tim produk untuk dipertimbangkan.',
  'General Inquiry': 'Pelanggan mengajukan pertanyaan umum. Tim CS perlu membalas dengan informasi yang diminta.',
});

/**
 * @param {string} messageText
 * @returns {Promise<string>} JSON text, like an LLM response body
 */
async function mockTriage(messageText) {
  const text = String(messageText).toLowerCase();
  const category = pickCategory(text);
  return JSON.stringify({
    category,
    sentiment: pickSentiment(text),
    urgency: pickUrgency(text, category),
    summary: SUMMARY_BY_CATEGORY[category],
  });
}

module.exports = { mockTriage };
