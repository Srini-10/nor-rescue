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
  // A bare refusal or a disputed order is insufficient. Require a direct
  // return/cancel instruction and still request a separate confirmation.
  const returnRequest = /^(?:(?:i don't want it anymore |i never ordered this )?(?:return it|cancel it)|(?:maine order hi nahi kiya |nahi chahiye ab )?(?:cancel karo|wapas le jao)|(?:अब नहीं चाहिए |मैंने यह ऑर्डर नहीं किया )?(?:वापस ले जाइए|रद्द कीजिए)|(?:இனி வேண்டாம் |நான் இதை ஆர்டர் செய்யவில்லை )?(?:திருப்பி அனுப்புங்கள்|ரத்து செய்யுங்கள்))$/u;
  const online = /^(?:(?:i did not have cash )?can i pay online(?: instead)?|send me a upi link(?: i will pay now)?|(?:cash nahi tha )?online pay kar sakta hoon kya|upi link bhej do(?: abhi pay karta hoon)?|(?:नकद नहीं था )?क्या मैं ऑनलाइन भुगतान कर सकता हूँ|(?:பணம் இல்லை )?ஆன்லைனில் செலுத்தலாமா)$/u;
  if (rto.test(text) || (reason==='CUSTOMER_REFUSED' && returnRequest.test(text))) return { type: 'propose', kind: 'rto', payload: 'customer requested return', expectedRevision: state.revision };
  if (prepaid.test(text) || (reason==='COD_NOT_READY' && online.test(text))) return { type: 'propose', kind: 'payment-mode', payload: { mode: 'prepaid' }, expectedRevision: state.revision };
  if (/\b(?:cancel|return|prepaid)\b|वापस|प्रीपेड|திருப்பி|ப்ரீபெய்ட்/u.test(text)) return null;
  if (reason === 'ADDRESS_ISSUE') {
    const address = parseAddressText(input, city);
    if (address.ok) return { type: 'propose', kind: 'address', payload: address.value, expectedRevision: state.revision };
  }
  // Keep a calendar date across turns, never a guessed slot. Re-parse the
  // combined answer against the current IST day before offering confirmation.
  if (/^(?:today|tomorrow|day after tomorrow|aaj|kal|parso|parson|आज|कल|परसों|இன்று|நாளை|நாளை மறுநாள்|\d{4}-\d{2}-\d{2})$/u.test(text)) {
    const result=parseReattemptText(text+' morning',now);
    return {type:'details',date:result.ok ? result.value.date : null,expectedRevision:state.revision};
  }
  const slotOnly=/^(?:morning|afternoon|evening|subah|dopahar|shaam|सुबह|दोपहर|शाम|காலை|மதியம்|மாலை)$/u.test(text);
  const previous = state.proposal?.kind==='reattempt' ? state.proposal.payload.date : state.pendingDate;
  const reattempt = parseReattemptText(slotOnly && previous ? previous+' '+text : input, now);
  if (reattempt.ok) return { type: 'propose', kind: 'reattempt', payload: reattempt.value, expectedRevision: state.revision };
  if (state.pendingDate) return {type:'details',date:null,expectedRevision:state.revision};
  return null;
}
