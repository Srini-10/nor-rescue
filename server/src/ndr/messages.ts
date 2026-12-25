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

const replies = {
  en: {
    handoff: 'Thank you. An operator will review your delivery.',
    review: 'We could not verify the change yet. It is awaiting review.',
    confirmed: 'The delivery system has confirmed your request.',
    invalid: 'We could not validate those details. Please check and try again.',
    clarify: 'Please send the updated details or ask for an operator.',
  },
  hinglish: {
    handoff: 'Dhanyavaad. Ek operator aapki delivery check karega.',
    review: 'Change abhi verify nahi hua hai. Review baaki hai.',
    confirmed: 'Delivery system ne aapki request confirm kar di hai.',
    invalid: 'Details verify nahi hui. Kripya check karke dobara bhejein.',
    clarify: 'Kripya nayi details bhejein ya operator se baat karein.',
  },
  hi: {
    handoff: 'धन्यवाद। एक कर्मचारी आपकी डिलीवरी की जाँच करेगा।',
    review: 'बदलाव की पुष्टि अभी नहीं हुई है। जाँच बाकी है।',
    confirmed: 'डिलीवरी सिस्टम ने आपके अनुरोध की पुष्टि कर दी है।',
    invalid: 'जानकारी की पुष्टि नहीं हुई। कृपया जाँच कर फिर भेजें।',
    clarify: 'कृपया नई जानकारी भेजें या कर्मचारी से बात करने के लिए कहें।',
  },
  ta: {
    handoff: 'நன்றி. ஒரு ஊழியர் உங்கள் டெலிவரியைச் சரிபார்ப்பார்.',
    review: 'மாற்றம் இன்னும் உறுதி செய்யப்படவில்லை. ஆய்வு நிலுவையில் உள்ளது.',
    confirmed: 'டெலிவரி அமைப்பு உங்கள் கோரிக்கையை உறுதி செய்துள்ளது.',
    invalid: 'விவரங்களைச் சரிபார்க்க முடியவில்லை. மீண்டும் அனுப்பவும்.',
    clarify: 'புதிய விவரங்களை அனுப்பவும் அல்லது ஊழியரிடம் பேசக் கேட்கவும்.',
  },
};
export type Reply = keyof typeof replies.en;
export function reply(lang: Language, kind: Reply) { return replies[lang][kind]; }

export function askSlot(lang: Language,date:string) {
  const prompts = {
    en:'Which time works for you — morning, afternoon or evening?',
    hinglish:'Kaunsa samay theek hai — subah, dopahar ya shaam?',
    hi:'कौन सा समय ठीक रहेगा — सुबह, दोपहर या शाम?',
    ta:'எந்த நேரம் வசதியாக இருக்கும் — காலை, மதியம் அல்லது மாலை?',
  };
  return date+' · '+prompts[lang];
}

// Plain text only. These responses never collect payment or authorize a write.
const guidance = {
  en: {
    pin:'That pincode needs six digits. Please send the corrected pincode.',
    options:'I cannot promise a refund or discount. Would you like another delivery attempt or a return to the sender?',
    redirect:'I can help with your delivery. What date and time slot would suit another attempt?',
  },
  hinglish: {
    pin:'Pincode chhe digit ka hona chahiye. Kripya sahi pincode bhejein.',
    options:'Main refund ya discount ka vaada nahi kar sakta. Dobara delivery chahiye ya sender ko return karein?',
    redirect:'Main delivery mein madad kar sakta hoon. Kaunsi date aur time slot theek rahegi?',
  },
  hi: {
    pin:'पिनकोड छह अंकों का होना चाहिए। कृपया सही पिनकोड भेजें।',
    options:'मैं रिफंड या छूट का वादा नहीं कर सकता। दोबारा डिलीवरी चाहेंगे या सामान वापस भेजना है?',
    redirect:'मैं डिलीवरी में मदद कर सकता हूँ। दोबारा प्रयास के लिए कौन सी तारीख और समय सुविधाजनक है?',
  },
  ta: {
    pin:'பின்கோடு ஆறு இலக்கங்களாக இருக்க வேண்டும். சரியான பின்கோடை அனுப்பவும்.',
    options:'பணத்தைத் திருப்பித் தருவதாகவோ தள்ளுபடி தருவதாகவோ உறுதி அளிக்க முடியாது. மீண்டும் டெலிவரி செய்யலாமா அல்லது அனுப்புநருக்குத் திருப்பி அனுப்பலாமா?',
    redirect:'டெலிவரிக்கு உதவ முடியும். மீண்டும் முயற்சிக்க எந்த தேதி மற்றும் நேரம் வசதியாக இருக்கும்?',
  },
};
export type Guidance = keyof typeof guidance.en;
export function guide(lang:Language,kind:Guidance) { return guidance[lang][kind]; }
