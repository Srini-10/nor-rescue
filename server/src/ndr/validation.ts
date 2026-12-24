// Pure validation only. Callers must obtain explicit confirmation and check
// pincode serviceability immediately before an address write.
export type Result<T> = { ok: true; value: T } | { ok: false; code: string };
export type Slot = 'morning' | 'afternoon' | 'evening';
export type Reattempt = { date: string; slot: Slot; note: string };
export type Address = { line1: string; landmark: string; city: string; pincode: string };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
function fail(code: string): { ok: false; code: string } { return { ok: false, code }; }

export function validateReattempt(input: unknown, now: Date): Result<Reattempt> {
  const data = record(input);
  if (!data || typeof data.date !== 'string') return fail('INVALID_DATE');
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data.date);
  if (!parts) return fail('INVALID_DATE');
  const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3]);
  if (year < 100) return fail('INVALID_DATE');
  const target = new Date(Date.UTC(year, month - 1, day));
  if (target.getUTCFullYear() !== year || target.getUTCMonth() !== month - 1 || target.getUTCDate() !== day) {
    return fail('INVALID_DATE');
  }
  const shifted = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  if (!Number.isFinite(shifted.getTime())) return fail('INVALID_CLOCK');
  const today = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  const offset = (target.getTime() - today) / 86_400_000;
  if (offset < 0 || offset > 3) return fail('DATE_OUT_OF_RANGE');
  if (target.getUTCDay() === 0) return fail('SUNDAY');
  if (data.slot !== 'morning' && data.slot !== 'afternoon' && data.slot !== 'evening') return fail('INVALID_SLOT');
  if (data.note !== undefined && typeof data.note !== 'string') return fail('INVALID_NOTE');
  return { ok: true, value: { date: data.date, slot: data.slot, note: data.note ?? '' } };
}

export function validateAddress(input: unknown): Result<Address> {
  const data = record(input);
  if (!data || typeof data.line1 !== 'string' || typeof data.city !== 'string' ||
      typeof data.pincode !== 'string' || (data.landmark !== undefined && typeof data.landmark !== 'string')) {
    return fail('INVALID_ADDRESS');
  }
  const line1 = data.line1.trim(), city = data.city.trim(), pincode = data.pincode.trim();
  if (!line1 || !city) return fail('INVALID_ADDRESS');
  if (!/^\d{6}$/.test(pincode)) return fail('INVALID_PINCODE');
  return { ok: true, value: { line1, city, pincode, landmark: (data.landmark ?? '').trim() } };
}
