import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReattemptText } from '../server/src/ndr/reattempt-parser.ts';
const now = new Date('2026-12-24T12:00:00Z');
test('extracts a small set of date and slot expressions in four languages', () => {
  const cases = [
    ['tomorrow morning', '2026-12-25', 'morning'],
    ['parso subah theek hai', '2026-12-26', 'morning'],
    ['कल शाम', '2026-12-25', 'evening'],
    ['நாளை மறுநாள் காலை', '2026-12-26', 'morning'],
    ['day after tomorrow afternoon', '2026-12-26', 'afternoon'],
    ['2026-12-25 evening', '2026-12-25', 'evening'],
  ];
  for (const [text, date, slot] of cases) assert.deepEqual(parseReattemptText(text, now), { ok: true, value: { date, slot, note: '' } });
  assert.equal(parseReattemptText('tomorrow morning', new Date('2026-12-24T20:00:00Z')).value.date, '2026-12-26');
});
test('ambiguity, negation and invalid dates never propose an action', () => {
  for (const text of ['not tomorrow morning', "don't deliver tomorrow morning", 'nahi tha, parso subah', 'tomorrow morning or evening', 'today or tomorrow morning', '2026-12-25 tomorrow morning', 'stop tomorrow morning', 'tomorrow', '2026-12-27 morning', '2026-12-28 morning']) {
    assert.equal(parseReattemptText(text, now).ok, false, text);
  }
  assert.equal(parseReattemptText(null, now).ok, false);
  assert.equal(parseReattemptText('tomorrow morning', new Date(NaN)).ok, false);
});
