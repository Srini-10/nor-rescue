import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, transition } from '../server/src/ndr/decision.ts';
const now = new Date('2026-12-24T12:00:00Z');
const next = (state, event, time = now, pincode) => transition(state, event, time, pincode);
const proposal = { type: 'propose', kind: 'reattempt', payload: { date: '2026-12-26', slot: 'morning', note: '' } };

test('explicit current confirmation authorizes exactly one effect in sequential use', () => {
  const offered = next(initialState(), proposal);
  assert.equal(offered.effect.type, 'confirm');
  assert.equal(offered.state.status, 'confirming');
  assert.equal(next(offered.state, { type: 'confirm', revision: 0, yes: true }).effect, null);
  const confirmed = next(offered.state, { type: 'confirm', revision: offered.state.revision, yes: true });
  assert.equal(confirmed.effect.type, 'dispatch');
  assert.deepEqual(confirmed.effect.action, offered.effect.action);
  assert.equal(next(confirmed.state, { type: 'confirm', revision: confirmed.state.revision, yes: true }).effect, null);
  assert.equal(next(confirmed.state, { type: 'complete', revision: 0, success: true }).state.status, 'authorized');
  assert.equal(next(confirmed.state, { type: 'complete', revision: confirmed.state.revision, success: true }).state.status, 'resolved');
});

test('changed or rejected proposals invalidate old confirmation; dates revalidate', () => {
  const first = next(initialState(), proposal);
  const invalid = next(first.state, { type: 'propose', kind: 'reattempt', payload: { date: '2026-12-27', slot: 'morning' } });
  assert.equal(invalid.effect.code, 'SUNDAY');
  assert.equal(invalid.state.proposal, null);
  assert.equal(next(invalid.state, { type: 'confirm', revision: first.state.revision, yes: true }).effect, null);
  const second = next(invalid.state, proposal);
  const rejected = next(second.state, { type: 'confirm', revision: second.state.revision, yes: false });
  assert.equal(rejected.state.status, 'open');
  assert.equal(next(rejected.state, { type: 'confirm', revision: second.state.revision, yes: true }).effect, null);
  const third = next(rejected.state, proposal);
  const expired = next(third.state, { type: 'confirm', revision: third.state.revision, yes: true }, new Date('2026-12-28T12:00:00Z'));
  assert.equal(expired.effect.type, 'invalid');
  assert.equal(expired.state.status, 'open');
});

test('address needs a matching trusted serviceability check at confirmation', () => {
  const event = { type: 'propose', kind: 'address', payload: { line1: 'Synthetic lane', city: 'Test city', pincode: '560001', landmark: '' } };
  const offered = next(initialState(), event);
  const missing = next(offered.state, { type: 'confirm', revision: offered.state.revision, yes: true });
  assert.equal(missing.effect.code, 'PINCODE_NOT_VERIFIED');
  const retry = next(missing.state, event);
  const ok = next(retry.state, { type: 'confirm', revision: retry.state.revision, yes: true }, now, '560001');
  assert.equal(ok.effect.type, 'dispatch');
  assert.equal(ok.effect.action.payload.pincode, '560001');
});

test('STOP dominates, clears proposal and suppresses later messages', () => {
  const offered = next(initialState(), proposal);
  const stopped = next(offered.state, { type: 'stop' });
  assert.equal(stopped.effect.type, 'opt-out');
  assert.equal(stopped.state.proposal, null);
  for (const event of [proposal, { type: 'reminder' }, { type: 'stop' }, { type: 'confirm', revision: offered.state.revision, yes: true }])
    assert.equal(next(stopped.state, event).effect, null);
  const authorized = next(offered.state, { type: 'confirm', revision: offered.state.revision, yes: true });
  assert.equal(next(authorized.state, { type: 'stop' }).effect.type, 'opt-out');
});

test('one reminder then handoff; payment and RTO proposals are constrained', () => {
  const once = next(initialState(), { type: 'reminder' });
  assert.equal(once.effect.type, 'reminder');
  const twice = next(once.state, { type: 'reminder' });
  assert.equal(twice.state.status, 'handoff');
  assert.equal(twice.effect.type, 'handoff');
  assert.equal(next(twice.state, proposal).effect, null);
  assert.equal(next(initialState(), { type: 'propose', kind: 'payment-mode', payload: { mode: 'cod' } }).effect.code, 'INVALID_ACTION');
  assert.equal(next(initialState(), { type: 'propose', kind: 'payment-mode', payload: { mode: 'prepaid' } }).effect.type, 'confirm');
  assert.equal(next(initialState(), { type: 'propose', kind: 'rto', payload: '' }).effect.code, 'INVALID_ACTION');
  assert.equal(next(initialState(), { type: 'propose', kind: 'rto', payload: 'customer refused' }).effect.type, 'confirm');
});
test('malformed booleans do not authorize or complete', () => {
  const offered = next(initialState(), proposal);
  assert.equal(next(offered.state, { type: 'confirm', revision: offered.state.revision, yes: 'false' }).effect, null);
  const authorized = next(offered.state, { type: 'confirm', revision: offered.state.revision, yes: true });
  assert.equal(next(authorized.state, { type: 'complete', revision: authorized.state.revision, success: 'true' }).state.status, 'authorized');
});
