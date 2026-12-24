import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAddressText } from '../server/src/ndr/address-parser.ts';
test('limited local address parsing yields fields for confirmation', () => {
  const cases = [
    'The address is wrong. It is 12 Test Lane, near Park, pincode 560001',
    'Address galat hai. 12 Test Lane, Park ke paas, pin 560001',
    'पता गलत है। 12 Test Lane, Park के पास, पिन कोड 560001',
    'முகவரி தவறு. 12 Test Lane, Park அருகில், பின்கோடு 560001',
  ];
  for (const input of cases) assert.deepEqual(parseAddressText(input, 'Test City'), { ok: true, value: { line1: '12 Test Lane', landmark: 'Park', city: 'Test City', pincode: '560001' } });
});
test('missing or ambiguous information does not produce an address', () => {
  for (const input of ['STOP', 'It is not 12 Test Lane, 560001', 'It is 12 Test Lane, 560001 or 560002', '12 Test Lane, 560001', 'It is 12 Test Lane, phone 9876543210', 'It is 12 Test Lane', '']) assert.equal(parseAddressText(input, 'City').ok, false, input);
  assert.equal(parseAddressText('It is 12 Test Lane, 560001', '').ok, false);
  assert.equal(parseAddressText(null, 'City').ok, false);
});
