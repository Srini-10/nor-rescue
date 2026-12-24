import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReattempt, validateAddress } from '../server/src/ndr/validation.ts';

const request = (date, slot = 'morning') => ({ date, slot });
const check = (date, now, slot) => validateReattempt(request(date, slot), new Date(now));

test('uses IST calendar days at the midnight boundary', () => {
  assert.equal(check('2026-12-24', '2026-12-24T18:29:59Z').ok, true);
  assert.equal(check('2026-12-24', '2026-12-24T18:30:00Z').code, 'DATE_OUT_OF_RANGE');
  assert.equal(check('2026-12-25', '2026-12-24T18:30:00Z').ok, true);
  assert.equal(check('2026-12-28', '2026-12-24T18:30:00Z', 'evening').ok, true);
  assert.equal(check('2026-12-29', '2026-12-24T18:30:00Z').code, 'DATE_OUT_OF_RANGE');
});

test('rejects Sunday, impossible dates and invalid slots', () => {
  assert.equal(check('2026-12-27', '2026-12-25T10:00:00Z').code, 'SUNDAY');
  assert.equal(check('2028-02-29', '2028-02-28T10:00:00Z', 'afternoon').ok, true);
  for (const date of ['2027-02-29', '2028-02-30', '2026-13-01', '2026-1-01', 'bad']) {
    assert.equal(check(date, '2026-01-01T00:00:00Z').code, 'INVALID_DATE');
  }
  assert.equal(check('2026-12-26', '2026-12-24T10:00:00Z', 'night').code, 'INVALID_SLOT');
  assert.equal(validateReattempt(request('2026-12-24'), new Date('bad')).code, 'INVALID_CLOCK');
});

test('rejects malformed input and normalizes optional note', () => {
  const now = new Date('2026-12-24T10:00:00Z');
  for (const input of [null, [], {}, { date: 42 }]) assert.equal(validateReattempt(input, now).ok, false);
  assert.equal(validateReattempt({ ...request('2026-12-24'), note: 4 }, now).code, 'INVALID_NOTE');
  assert.deepEqual(validateReattempt(request('2026-12-24'), now).value, { date: '2026-12-24', slot: 'morning', note: '' });
});

test('validates address shape without returning private input on failure', () => {
  const address = { line1: '  1 Main Road  ', city: ' Chennai ', pincode: ' 600001 ', landmark: ' near park ' };
  assert.deepEqual(validateAddress(address), { ok: true, value: { line1: '1 Main Road', city: 'Chennai', pincode: '600001', landmark: 'near park' } });
  assert.equal(validateAddress({ ...address, pincode: '60001' }).code, 'INVALID_PINCODE');
  assert.equal(validateAddress({ ...address, line1: ' ' }).code, 'INVALID_ADDRESS');
  assert.equal(validateAddress({ ...address, landmark: 9 }).code, 'INVALID_ADDRESS');
  assert.deepEqual(validateAddress(null), { ok: false, code: 'INVALID_ADDRESS' });
  assert.equal(validateAddress({ ...address, landmark: undefined }).value.landmark, '');
});
