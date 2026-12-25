import { validateAddress } from './validation.ts';
import type { Address } from './validation.ts';
export type ParsedAddress = { ok: true; value: Address } | { ok: false; code: string };
// Limited local parsing only. The supplied city is contextual, not inferred;
// show every field for explicit confirmation and verify serviceability before use.
export function parseAddressText(input: unknown, city: unknown): ParsedAddress {
  if (typeof input !== 'string' || input.length > 2000 || typeof city !== 'string') return { ok: false, code: 'INVALID_INPUT' };
  const fields = addressFields(input,6);
  return fields ? validateAddress({...fields,city}) : {ok:false,code:'NEED_ADDRESS'};
}

// A five-digit entry is never serviceable. Retain only the other fields
// while asking for a replacement, and never pad or guess missing digits.
export function incompleteAddress(input:string, city:string) {
  const fields=addressFields(input,5);
  if (!fields || !city.trim()) return null;
  return {line1:fields.line1,landmark:fields.landmark,city};
}
function addressFields(input:string, digits:number) {
  if (input.length>2000) return null;
  const text = input.normalize('NFKC').trim();
  if (/(?:^|[\s,.!?])(?:stop|unsubscribe|not|nahi|nahin|नहीं|வேண்டாம்|இல்லை)(?=$|[\s,.!?])/iu.test(text)) return null;
  const pins = [...text.matchAll(/(?<!\d)\d{5,}(?!\d)/gu)];
  if (pins.length !== 1 || pins[0].index === undefined || pins[0][0].length!==digits || !/^[.।! ]*$/u.test(text.slice(pins[0].index+digits))) return null;
  const intro = /(?:ghar ka number missing tha[.!]?\s*|full address\s*:|it is\s+|address galat hai[.!]?\s*|pata galat hai[.!]?\s*|पता गलत है[।.!]?\s*|முகவரி தவறு[.!]?\s*)/iu.exec(text);
  if (!intro || intro.index + intro[0].length >= pins[0].index) return null;
  let body = text.slice(intro.index + intro[0].length, pins[0].index);
  body = body.replace(/(?:pincode|pin|पिनकोड|पिन कोड|பின்கோடு)\s*[:\-]?\s*$/iu, '').replace(/^[\s,.:;-]+|[\s,.:;-]+$/gu, '');
  const parts = body.split(',').map(part => part.trim()).filter(Boolean);
  if (!parts.length) return null;
  let landmark = '';
  const last = parts[parts.length - 1];
  const near = /^(?:near|landmark)\s+(.+)$/iu.exec(last) ?? /^(.+?)\s+(?:ke paas|के पास|அருகில்)$/iu.exec(last);
  if (near) { landmark = near[1].trim(); parts.pop(); }
  return parts.length ? { line1:parts.join(', '), landmark, pincode:pins[0][0] } : null;
}
