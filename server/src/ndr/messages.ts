import type { Action } from './decision.ts';
import type { Slot } from './validation.ts';
export type Language = 'en' | 'hinglish' | 'hi' | 'ta';
export type Reason = 'CUSTOMER_NOT_REACHABLE' | 'ADDRESS_ISSUE' | 'FUTURE_DELIVERY_REQUESTED' | 'CUSTOMER_REFUSED' | 'COD_NOT_READY';
const openings: Record<Language, Record<Reason | 'OTHER', string>> = {
  en: {
    CUSTOMER_NOT_REACHABLE: "We couldn't reach you for delivery. What date and time slot would suit another attempt?",
    ADDRESS_ISSUE: 'The delivery address needs clarification. Please share the corrected address and six-digit pincode.',
    FUTURE_DELIVERY_REQUESTED: 'When would you like another delivery attempt? Please share a date and morning, afternoon or evening slot.',
    CUSTOMER_REFUSED: 'We understand you may not want the shipment. Would you like it returned to the sender?',
    COD_NOT_READY: 'Would you prefer another delivery attempt or switch to prepaid? We can request a payment link.',
    OTHER: 'How can we help resolve your delivery?',
  },
  hinglish: {
    CUSTOMER_NOT_REACHABLE: 'Delivery ke liye aapse sampark nahi ho paya. Dobara attempt ke liye kaunsi date aur time slot theek rahegi?',
    ADDRESS_ISSUE: 'Delivery address clear nahi hai. Kripya sahi address aur six-digit pincode batayein.',
    FUTURE_DELIVERY_REQUESTED: 'Dobara delivery ke liye date aur morning, afternoon ya evening slot batayein.',
    CUSTOMER_REFUSED: 'Agar aap shipment nahi chahte, kya use sender ko return karna hai?',
    COD_NOT_READY: 'Kya aap dobara delivery chahenge ya prepaid par switch karna chahenge? Hum payment link mang sakte hain.',
    OTHER: 'Aapki delivery resolve karne mein hum kaise madad karein?',
  },
  hi: {
    CUSTOMER_NOT_REACHABLE: 'डिलीवरी के लिए आपसे संपर्क नहीं हो पाया। दोबारा प्रयास के लिए कौन सी तारीख और समय सुविधाजनक है?',
    ADDRESS_ISSUE: 'डिलीवरी पता स्पष्ट नहीं है। कृपया सही पता और छह अंकों का पिनकोड बताएं।',
    FUTURE_DELIVERY_REQUESTED: 'दोबारा डिलीवरी के लिए तारीख और सुबह, दोपहर या शाम का समय बताएं।',
    CUSTOMER_REFUSED: 'यदि आप शिपमेंट नहीं चाहते, क्या इसे भेजने वाले को वापस करना है?',
    COD_NOT_READY: 'क्या आप दोबारा डिलीवरी चाहते हैं या प्रीपेड पर बदलना चाहते हैं? हम भुगतान लिंक मांग सकते हैं।',
    OTHER: 'आपकी डिलीवरी में हम कैसे मदद कर सकते हैं?',
  },
  ta: {
    CUSTOMER_NOT_REACHABLE: 'டெலிவரிக்காக உங்களை தொடர்பு கொள்ள முடியவில்லை. மீண்டும் முயற்சிக்க எந்த தேதி மற்றும் நேரம் வசதியாக இருக்கும்?',
    ADDRESS_ISSUE: 'டெலிவரி முகவரி தெளிவாக இல்லை. சரியான முகவரி மற்றும் ஆறு இலக்க பின்கோடை தெரிவிக்கவும்.',
    FUTURE_DELIVERY_REQUESTED: 'மீண்டும் டெலிவரி செய்ய தேதி மற்றும் காலை, மதியம் அல்லது மாலை நேரத்தை தெரிவிக்கவும்.',
    CUSTOMER_REFUSED: 'இந்த பார்சல் வேண்டாம் என்றால் அனுப்புநருக்குத் திருப்பி அனுப்ப வேண்டுமா?',
    COD_NOT_READY: 'மீண்டும் டெலிவரி வேண்டுமா அல்லது ப்ரீபெய்டுக்கு மாற்ற வேண்டுமா? கட்டண இணைப்பைக் கோரலாம்.',
    OTHER: 'உங்கள் டெலிவரிக்கு எவ்வாறு உதவலாம்?',
  },
};
const slots: Record<Language, Record<Slot, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hinglish: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
};
const labels: Record<Language, { prefix: string; reattempt: string; address: string; payment: string; rto: string; note: string }> = {
  en: { prefix: 'Please confirm', reattempt: 'Reattempt', address: 'Address', payment: 'Switch to prepaid', rto: 'Return to sender', note: 'Note' },
  hinglish: { prefix: 'Kripya confirm karein', reattempt: 'Dobara delivery', address: 'Address', payment: 'Prepaid par switch', rto: 'Sender ko return', note: 'Note' },
  hi: { prefix: 'कृपया पुष्टि करें', reattempt: 'दोबारा डिलीवरी', address: 'पता', payment: 'प्रीपेड पर बदलें', rto: 'भेजने वाले को वापस', note: 'नोट' },
  ta: { prefix: 'தயவுசெய்து உறுதிப்படுத்தவும்', reattempt: 'மீண்டும் டெலிவரி', address: 'முகவரி', payment: 'ப்ரீபெய்டுக்கு மாற்றம்', rto: 'அனுப்புநருக்குத் திருப்புதல்', note: 'குறிப்பு' },
};
const reminders: Record<Language, string> = {
  en: 'A reminder about your delivery. Please reply when convenient.',
  hinglish: 'Aapki delivery ke baare mein ek reminder. Suvidha ke anusaar reply karein.',
  hi: 'आपकी डिलीवरी के बारे में एक याद दिलाने वाला संदेश। सुविधा के अनुसार जवाब दें।',
  ta: 'உங்கள் டெலிவரி பற்றிய நினைவூட்டல். வசதியான போது பதிலளிக்கவும்.',
};
function language(value: unknown): Language {
  return value === 'hinglish' || value === 'hi' || value === 'ta' ? value : 'en';
}
export function opening(lang: unknown, reason: unknown): string {
  const table = openings[language(lang)];
  return typeof reason === 'string' && Object.hasOwn(table, reason) ? table[reason as Reason | 'OTHER'] : table.OTHER;
}
export function reminder(lang: unknown): string { return reminders[language(lang)]; }
// Render as plain text to the authenticated customer; address data is sensitive.
export function confirmation(lang: unknown, action: Action): string {
  const locale = language(lang);
  const label = labels[locale];
  let detail: string;
  if (action.kind === 'reattempt') {
    detail = `${label.reattempt}: ${action.payload.date}, ${slots[locale][action.payload.slot]}`;
    if (action.payload.note) detail += `; ${label.note}: ${action.payload.note}`;
  } else if (action.kind === 'address') {
    detail = `${label.address}: ${[action.payload.line1, action.payload.landmark, action.payload.city, action.payload.pincode].filter(Boolean).join(', ')}`;
  } else if (action.kind === 'payment-mode') detail = label.payment;
  else detail = `${label.rto}: ${action.payload.reason}`;
  return `${label.prefix}: ${detail}?`;
}
