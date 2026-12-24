import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyControl } from '../server/src/ndr/control.ts';
import { opening, reminder, confirmation } from '../server/src/ndr/messages.ts';
test('exact controls fail closed for ambiguous or compound text', () => {
  for (const phrase of ['STOP', 'Please stop!', 'STOP, no more!', 'बंद करें', 'நிறுத்து']) assert.equal(classifyControl(phrase), 'stop');
  for (const phrase of ['Yes, correct.', 'Haan sahi hai', 'हाँ सही है', 'ஆமாம்']) assert.equal(classifyControl(phrase), 'confirm');
  for (const phrase of ['No', 'नहीं', 'இல்லை']) assert.equal(classifyControl(phrase), 'reject');
  for (const phrase of ["don't stop", 'yes but not yet', 'I can confirm tomorrow', '', 'x'.repeat(257), null]) assert.equal(classifyControl(phrase), 'unknown');
});
test('four languages have reason-specific openings and reminders', () => {
  const langs = ['en', 'hinglish', 'hi', 'ta'];
  const reasons = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
  for (const lang of langs) {
    const prompts = reasons.map(reason => opening(lang, reason));
    assert.equal(new Set(prompts).size, reasons.length);
    for (const prompt of prompts) assert.ok(prompt.length > 20);
    assert.ok(reminder(lang).length > 20);
  }
  assert.equal(opening('unknown', 'unknown'), opening('en', 'OTHER'));
});
test('confirmations include action details for customer review', () => {
  const reattempt = { kind: 'reattempt', payload: { date: '2026-12-26', slot: 'morning', note: 'call first' } };
  const address = { kind: 'address', payload: { line1: 'Synthetic lane', landmark: 'test', city: 'City', pincode: '560001' } };
  for (const lang of ['en', 'hinglish', 'hi', 'ta']) {
    const r = confirmation(lang, reattempt);
    assert.match(r, /2026-12-26/);
    assert.match(r, /call first/);
    const a = confirmation(lang, address);
    for (const part of ['Synthetic lane', 'test', 'City', '560001']) assert.ok(a.includes(part));
    assert.ok(confirmation(lang, { kind: 'rto', payload: { reason: 'not ordered' } }).includes('not ordered'));
    assert.ok(confirmation(lang, { kind: 'payment-mode', payload: { mode: 'prepaid' } }).length > 10);
  }
  assert.ok(confirmation('ta', reattempt).includes('காலை'));
  assert.ok(confirmation('hi', reattempt).includes('सुबह'));
});
