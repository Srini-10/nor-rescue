// Exact, fail-closed control phrases only. Natural-language extraction is separate.
// Confirm is valid only for the currently displayed proposal and revision.
export type Control = 'stop' | 'confirm' | 'reject' | 'unknown';
const stops = new Set([
  'stop', 'unsubscribe', 'opt out', 'stop messaging me', 'do not contact me',
  'please stop', 'mat sampark karo', 'बंद करें', 'संपर्क मत करें', 'நிறுத்து', 'தொடர்பு கொள்ள வேண்டாம்',
]);
const confirms = new Set([
  'yes', 'yes correct', 'yes that is correct', 'confirm', 'correct',
  'haan', 'haan sahi hai', 'han sahi hai', 'ji haan', 'हाँ', 'हाँ सही है', 'सही है',
  'ஆமாம்', 'சரி', 'ஆம் சரி',
]);
const rejects = new Set([
  'no', 'no incorrect', 'not correct', 'nahi', 'nahin', 'नहीं', 'गलत है', 'இல்லை', 'தவறு',
]);
export function classifyControl(input: unknown): Control {
  if (typeof input !== 'string' || input.length > 256) return 'unknown';
  const phrase = input.normalize('NFKC').toLowerCase().replace(/[.,!?।]/gu, '').replace(/\s+/gu, ' ').trim();
  if (stops.has(phrase) || (/\bstop\b/u.test(phrase) && !/\b(?:do not|don't|don t|dont|never) stop\b/u.test(phrase))) return 'stop';
  if (confirms.has(phrase)) return 'confirm';
  if (rejects.has(phrase)) return 'reject';
  return 'unknown';
}
