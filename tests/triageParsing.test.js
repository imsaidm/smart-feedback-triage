const { parseTriageOutput, FALLBACK_TRIAGE } = require('../backend/src/triage/parse');
const { createTriageService } = require('../backend/src/triage/llmClient');
const { mockTriage } = require('../backend/src/triage/mockTriage');
const { fastRetry, silentLogger, serverError } = require('./helpers');

describe('parseTriageOutput', () => {
  test('reads a clean JSON answer', () => {
    const raw = JSON.stringify({ category: 'Billing', sentiment: 'Negative', urgency: 'Critical', summary: 'Saldo terpotong dua kali. Cek transaksi.' });

    const { triage, valid } = parseTriageOutput(raw);

    expect(valid).toBe(true);
    expect(triage).toEqual({ category: 'Billing', sentiment: 'Negative', urgency: 'Critical', summary: 'Saldo terpotong dua kali. Cek transaksi.' });
  });

  test('reads JSON wrapped in a markdown fence with extra text around it', () => {
    const raw = 'Berikut hasilnya:\n```json\n{"category":"bug","sentiment":"negative","urgency":"HIGH","summary":"App force close."}\n```\nSemoga membantu.';

    const { triage, valid } = parseTriageOutput(raw);

    expect(valid).toBe(true);
    expect(triage.category).toBe('Bug/Technical Issue');
    expect(triage.sentiment).toBe('Negative');
    expect(triage.urgency).toBe('High');
  });

  test('falls back completely when the answer is not JSON', () => {
    const { triage, valid, problems } = parseTriageOutput('Maaf, saya tidak bisa membantu.');

    expect(valid).toBe(false);
    expect(triage).toEqual(FALLBACK_TRIAGE);
    expect(problems[0]).toMatch(/not valid JSON/);
  });

  test('replaces only the invalid fields and keeps the good ones', () => {
    const raw = '{"category":"Billing","sentiment":"Angry","urgency":"Super Urgent","summary":"Refund belum masuk."}';

    const { triage, valid, problems } = parseTriageOutput(raw);

    expect(valid).toBe(false);
    expect(triage.category).toBe('Billing');
    expect(triage.summary).toBe('Refund belum masuk.');
    expect(triage.sentiment).toBe(FALLBACK_TRIAGE.sentiment);
    expect(triage.urgency).toBe(FALLBACK_TRIAGE.urgency);
    expect(problems).toHaveLength(2);
  });

  test('cuts the summary to at most 2 sentences', () => {
    const raw = '{"category":"Billing","sentiment":"Neutral","urgency":"Low","summary":"Satu. Dua. Tiga. Empat."}';

    expect(parseTriageOutput(raw).triage.summary).toBe('Satu. Dua.');
  });

  test.each([null, undefined, 42, '[]', '{"category": }'])('never throws on %p', (raw) => {
    expect(() => parseTriageOutput(raw)).not.toThrow();
    expect(parseTriageOutput(raw).triage).toEqual(FALLBACK_TRIAGE);
  });
});

describe('createTriageService', () => {
  test('uses the fallback triage when the LLM keeps failing', async () => {
    const callLlm = jest.fn(async () => { throw serverError('llm', 503); });
    const triageMessage = createTriageService({ callLlm, retryOptions: fastRetry, logger: silentLogger });

    const result = await triageMessage('Aplikasi error');

    expect(callLlm).toHaveBeenCalledTimes(3);
    expect(result.source).toBe('fallback');
    expect(result.triage).toEqual(FALLBACK_TRIAGE);
  });

  test('marks a malformed LLM answer as fallback', async () => {
    const triageMessage = createTriageService({ callLlm: async () => 'not json', retryOptions: fastRetry, logger: silentLogger });

    const result = await triageMessage('Halo');

    expect(result.source).toBe('fallback');
  });

  test('the mock triage flags a payment crash as Bug/Technical Issue with High urgency', async () => {
    const { triage, valid } = parseTriageOutput(await mockTriage('Aplikasi selalu force close saat saya klik tombol bayar!'));

    expect(valid).toBe(true);
    expect(triage.category).toBe('Bug/Technical Issue');
    expect(triage.urgency).toBe('High');
    expect(triage.sentiment).toBe('Negative');
  });
});
