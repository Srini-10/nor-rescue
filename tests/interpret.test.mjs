import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretCustomer } from '../server/src/ndr/interpret.ts';
import { initialState, transition } from '../server/src/ndr/decision.ts';
const now = new Date('2026-12-24T05:00:00Z');
const parse = (state, input, reason = 'CUSTOMER_UNAVAILABLE') => interpretCustomer(state, input, reason, 'Test City', now);
test('proposal needs a separate explicit confirmation', () => {
  const state = initialState();
  const proposal = parse(state, 'tomorrow morning');
  assert.equal(proposal.type, 'propose');
  const offered = transition(state, proposal, now);
  assert.equal(offered.effect.type, 'confirm');
  assert.equal(parse(offered.state, 'maybe'), null);
  const confirmation = parse(offered.state, 'yes');
  assert.deepEqual(confirmation, { type: 'confirm', revision: offered.state.revision, yes: true });
  assert.equal(transition(offered.state, confirmation, now).effect.type, 'dispatch');
});
test('STOP overrides proposals and terminal states suppress further proposals', () => {
  const offered = transition(initialState(), parse(initialState(), 'tomorrow morning'), now);
  const stop = parse(offered.state, 'STOP');
  assert.deepEqual(stop, { type: 'stop' });
  const stopped = transition(offered.state, stop, now);
  assert.equal(stopped.effect.type, 'opt-out');
  assert.equal(parse(stopped.state, 'tomorrow morning'), null);
  assert.equal(parse({ ...stopped.state, status: 'authorized' }, 'yes'), null);
});
test('mixed and negated return or prepaid intents are not guessed', () => {
  const state = initialState();
  assert.equal(parse(state, 'cancel it').kind, 'rto');
  assert.equal(parse(state, 'please switch to prepaid').kind, 'payment-mode');
  for (const input of ["don't cancel it", 'cancel it and try tomorrow morning', 'should I switch to prepaid?', 'prepaid or tomorrow morning']) {
    assert.equal(parse(state, input), null, input);
  }
  assert.equal(parse(state, {}), null);
});
test('address requires confirmation and matching verified pincode', () => {
  const state = initialState();
  const text = 'The address is wrong. It is 12 Test Lane, near Park, pincode 560001';
  const proposal = parse(state, text, 'ADDRESS_ISSUE');
  assert.equal(proposal.kind, 'address');
  const offered = transition(state, proposal, now);
  const confirmation = parse(offered.state, 'yes');
  assert.equal(transition(offered.state, confirmation, now).effect.type, 'invalid');
  assert.equal(transition(offered.state, confirmation, now, '560001').effect.type, 'dispatch');
});
test('replacing a proposal invalidates a prior confirmation revision', () => {
  const state = initialState();
  const first = transition(state, parse(state, 'tomorrow morning'), now);
  const oldYes = parse(first.state, 'yes');
  const second = transition(first.state, parse(first.state, 'tomorrow evening'), now);
  assert.notEqual(second.state.revision, first.state.revision);
  assert.equal(transition(second.state, oldYes, now).effect, null);
});
