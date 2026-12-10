const { CATEGORIES, SENTIMENTS, URGENCIES } = require('../constants');

// Used when the LLM answer cannot be trusted at all. "Medium" keeps the
// message visible on the dashboard without firing the High/Critical
// escalation from a guess.
const FALLBACK_TRIAGE = Object.freeze({
  category: 'General Inquiry',
  sentiment: 'Neutral',
  urgency: 'Medium',
  summary: 'Pesan belum bisa dianalisis otomatis. Mohon dicek manual oleh tim operasional.',
});

const MAX_SUMMARY_SENTENCES = 2;
const MAX_SUMMARY_LENGTH = 400;

// LLMs often wrap JSON in ```json fences or add text around it.
// Take the first {...} block we can find.
function extractJsonText(raw) {
  if (typeof raw !== 'string') return null;
  const withoutFences = raw.replace(/```(?:json)?/gi, '');
  const start = withoutFences.indexOf('{');
  const end = withoutFences.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  return withoutFences.slice(start, end + 1);
}

function toObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  const jsonText = extractJsonText(raw);
  if (!jsonText) return null;
  try {
    const parsed = JSON.parse(jsonText);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// Case-insensitive match against the allowed values, plus a few common
// variants ("bug", "technical issue", "urgent"...).
function matchEnum(value, allowed, aliases = {}) {
  if (typeof value !== 'string') return null;
  const needle = value.trim().toLowerCase();
  const exact = allowed.find((option) => option.toLowerCase() === needle);
  if (exact) return exact;
  // Object.hasOwn: an answer like "constructor" must not match Object.prototype.
  return Object.hasOwn(aliases, needle) ? aliases[needle] : null;
}

const CATEGORY_ALIASES = Object.freeze({
  bug: 'Bug/Technical Issue',
  'technical issue': 'Bug/Technical Issue',
  'bug / technical issue': 'Bug/Technical Issue',
  technical: 'Bug/Technical Issue',
  payment: 'Billing',
  'feature': 'Feature Request',
  inquiry: 'General Inquiry',
  general: 'General Inquiry',
});

const URGENCY_ALIASES = Object.freeze({
  urgent: 'High',
  normal: 'Medium',
});

function cleanSummary(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  // A sentence ends at . ! or ? followed by a space, so "Rp 50.000" or
  // "versi 2.1" are not cut in the middle.
  const sentences = value.trim().replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
  return sentences.slice(0, MAX_SUMMARY_SENTENCES).join(' ').slice(0, MAX_SUMMARY_LENGTH);
}

/**
 * Turns whatever the LLM returned into a safe triage object.
 * Never throws. Fields that cannot be read fall back one by one, and
 * `valid` says whether the whole answer was usable.
 *
 * @param {unknown} raw  string (LLM text) or already-parsed object
 * @returns {{ triage: {category: string, sentiment: string, urgency: string, summary: string}, valid: boolean, problems: string[] }}
 */
function parseTriageOutput(raw) {
  const obj = toObject(raw);
  if (!obj) {
    return { triage: { ...FALLBACK_TRIAGE }, valid: false, problems: ['response is not valid JSON'] };
  }

  const fields = {
    category: matchEnum(obj.category, CATEGORIES, CATEGORY_ALIASES),
    sentiment: matchEnum(obj.sentiment, SENTIMENTS),
    urgency: matchEnum(obj.urgency, URGENCIES, URGENCY_ALIASES),
    summary: cleanSummary(obj.summary),
  };

  const problems = Object.entries(fields)
    .filter(([, value]) => value === null)
    .map(([name]) => `missing or invalid "${name}"`);

  const triage = Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [name, value ?? FALLBACK_TRIAGE[name]])
  );

  return { triage, valid: problems.length === 0, problems };
}

module.exports = { parseTriageOutput, FALLBACK_TRIAGE };
