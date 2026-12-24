import { classifyControl } from './control.ts';
import { parseAddressText } from './address-parser.ts';
import { parseReattemptText } from './reattempt-parser.ts';
import type { Event, State } from './decision.ts';

// Local, deliberately limited interpreter. Null means clarify or hand off.
// The caller must serialize turns, enforce tenant/customer auth, and apply the
// event atomically. Never treat this module as confirmation or serviceability.
export function interpretCustomer(state: State, input: unknown, reason: string, city: string, now: Date): Event | null {
  if (typeof input !== 'string' || input.length > 2000) return null;
  const control = classifyControl(input);
  if (control === 'stop') return { type: 'stop' };
  if (state.status === 'opted-out' || state.status === 'resolved' || state.status === 'handoff' || state.status === 'authorized') return null;
  if (state.status === 'confirming' && control === 'confirm') return { type: 'confirm', revision: state.revision, yes: true };
  if (state.status === 'confirming' && control === 'reject') return { type: 'confirm', revision: state.revision, yes: false };
  const text = input.normalize('NFKC').toLowerCase().replace(/[.,!?।]/gu, ' ').replace(/\s+/gu, ' ').trim();
  // Only complete, unambiguous commands create these proposals. Mixed or
  // negated action requests must be clarified instead of guessing.
  const rto = /^(?:please )?(?:cancel it|return to sender|send it back|return kar do|वापस भेजें|திருப்பி அனுப்புங்கள்)(?: please)?$/u;
  const prepaid = /^(?:please )?(?:switch to prepaid|change to prepaid|prepaid kar do|प्रीपेड पर बदलें|ப்ரீபெய்டுக்கு மாற்றவும்)(?: please)?$/u;
  if (rto.test(text)) return { type: 'propose', kind: 'rto', payload: 'customer requested return', expectedRevision: state.revision };
  if (prepaid.test(text)) return { type: 'propose', kind: 'payment-mode', payload: { mode: 'prepaid' }, expectedRevision: state.revision };
  if (/\b(?:cancel|return|prepaid)\b|वापस|प्रीपेड|திருப்பி|ப்ரீபெய்ட்/u.test(text)) return null;
  if (reason === 'ADDRESS_ISSUE') {
    const address = parseAddressText(input, city);
    if (address.ok) return { type: 'propose', kind: 'address', payload: address.value, expectedRevision: state.revision };
  }
  const reattempt = parseReattemptText(input, now);
  if (reattempt.ok) return { type: 'propose', kind: 'reattempt', payload: reattempt.value, expectedRevision: state.revision };
  return null;
}
