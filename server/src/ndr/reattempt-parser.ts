import { validateReattempt } from './validation.ts';
import type { Reattempt, Slot } from './validation.ts';
export type Parsed = { ok: true; value: Reattempt } | { ok: false; code: string };
// Conservative local extraction; not authorization. Ambiguity must lead to clarification.
export function parseReattemptText(input: unknown, now: Date): Parsed {
  if (typeof input !== 'string' || input.length > 2000 || !Number.isFinite(now.getTime())) return { ok: false, code: 'INVALID_INPUT' };
  let text = ` ${input.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}-]+/gu, ' ').trim().replace(/\s+/gu, ' ')} `;
  // Only discard a past absence clause. Keep all negation in the requested slot.
  text=text.replace(/^ main ghar (?:pe|par) nahi th(?:a|i) /u,' ');
  const has = (phrase: string) => text.includes(` ${phrase} `);
  if (['not', 'no', 'dont', 'don t', 'cannot', 'can t', 'never', 'unavailable', 'busy', 'stop', 'nahi', 'nahin', 'मत', 'नहीं', 'வேண்டாம்', 'இல்லை'].some(has)) return { ok: false, code: 'AMBIGUOUS' };
  const offsets: number[] = [];
  for (const phrase of ['day after tomorrow', 'நாளை மறுநாள்']) {
    if (has(phrase)) { offsets.push(2); text = text.replace(` ${phrase} `, ' '); }
  }
  if (['parso', 'parson', 'परसों'].some(has)) offsets.push(2);
  if (['tomorrow', 'kal', 'कल', 'நாளை'].some(has)) offsets.push(1);
  if (['today', 'aaj', 'आज', 'இன்று'].some(has)) offsets.push(0);
  const dates = [...text.matchAll(/(?:^|\s)(\d{4}-\d{2}-\d{2})(?=\s|$)/gu)].map(match => match[1]);
  if (new Set(offsets).size > 1 || new Set(dates).size > 1 || (offsets.length > 0 && dates.length > 0)) return { ok: false, code: 'AMBIGUOUS_DATE' };
  const foundSlots: Slot[] = [];
  if (['morning', 'subah', 'सुबह', 'காலை'].some(has)) foundSlots.push('morning');
  if (['afternoon', 'dopahar', 'दोपहर', 'மதியம்'].some(has)) foundSlots.push('afternoon');
  if (['evening', 'shaam', 'शाम', 'மாலை'].some(has)) foundSlots.push('evening');
  if (foundSlots.length > 1) return { ok: false, code: 'AMBIGUOUS_SLOT' };
  if ((!dates.length && !offsets.length) || !foundSlots.length) return { ok: false, code: 'NEED_DETAILS' };
  const shifted = new Date(now.getTime() + 19800000);
  const base = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  const date = dates[0] ?? new Date(base + offsets[0] * 86400000).toISOString().slice(0, 10);
  return validateReattempt({ date, slot: foundSlots[0], note: '' }, now);
}
