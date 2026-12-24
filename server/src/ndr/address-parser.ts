import { validateAddress } from './validation.ts';
import type { Address } from './validation.ts';
export type ParsedAddress = { ok: true; value: Address } | { ok: false; code: string };
// Limited local parsing only. The supplied city is contextual, not inferred;
// show every field for explicit confirmation and verify serviceability before use.
export function parseAddressText(input: unknown, city: unknown): ParsedAddress {
  if (typeof input !== 'string' || input.length > 2000 || typeof city !== 'string') return { ok: false, code: 'INVALID_INPUT' };
  const text = input.normalize('NFKC').trim();
  if (/(?:^|[\s,.!?])(?:stop|unsubscribe|not|nahi|nahin|नहीं|வேண்டாம்|இல்லை)(?=$|[\s,.!?])/iu.test(text)) return { ok: false, code: 'AMBIGUOUS' };
  const pins = [...text.matchAll(/(?<!\d)\d{6}(?!\d)/gu)];
  if (pins.length !== 1 || pins[0].index === undefined) return { ok: false, code: 'NEED_PINCODE' };
  const intro = /(?:full address\s*:|it is\s+|address galat hai[.!]?\s*|pata galat hai[.!]?\s*|पता गलत है[।.!]?\s*|முகவரி தவறு[.!]?\s*)/iu.exec(text);
  if (!intro || intro.index + intro[0].length >= pins[0].index) return { ok: false, code: 'NEED_ADDRESS' };
  let body = text.slice(intro.index + intro[0].length, pins[0].index);
  body = body.replace(/(?:pincode|pin|पिनकोड|पिन कोड|பின்கோடு)\s*[:\-]?\s*$/iu, '').replace(/^[\s,.:;-]+|[\s,.:;-]+$/gu, '');
  const parts = body.split(',').map(part => part.trim()).filter(Boolean);
  if (!parts.length) return { ok: false, code: 'NEED_ADDRESS' };
  let landmark = '';
  const last = parts[parts.length - 1];
  const near = /^(?:near|landmark)\s+(.+)$/iu.exec(last) ?? /^(.+?)\s+(?:ke paas|के पास|அருகில்)$/iu.exec(last);
  if (near) { landmark = near[1].trim(); parts.pop(); }
  return validateAddress({ line1: parts.join(', '), landmark, city, pincode: pins[0][0] });
}
