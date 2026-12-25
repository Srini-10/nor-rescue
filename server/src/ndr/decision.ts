import { validateAddress, validateReattempt } from './validation.ts';
import type { Address, Reattempt } from './validation.ts';

// Pure policy only: persist state and effect atomically with a revision check.
// The caller must authenticate, interpret explicit customer intent, check serviceability,
// and coordinate STOP with in-flight writes. Never log the address-bearing state.
export type Action =
  | { kind: 'reattempt'; payload: Reattempt }
  | { kind: 'address'; payload: Address }
  | { kind: 'payment-mode'; payload: { mode: 'prepaid' } }
  | { kind: 'rto'; payload: { reason: string } };
export type Status = 'open' | 'confirming' | 'authorized' | 'resolved' | 'handoff' | 'opted-out';
export type State = { status: Status; revision: number; reminderSent: boolean; proposal: Action | null; pendingDate?: string; addressDraft?: {encrypted:string} };
export type Event =
  | { type: 'details'; date: string | null; expectedRevision: number; addressDraft?: {encrypted:string} }
  | { type: 'propose'; kind: Action['kind']; payload: unknown; expectedRevision?: number }
  | { type: 'confirm'; revision: number; yes: boolean }
  | { type: 'stop' }
  | { type: 'reminder' }
  | { type: 'handoff' }
  | { type: 'complete'; revision: number; success: boolean };
export type Effect =
  | { type: 'confirm'; revision: number; action: Action }
  | { type: 'dispatch'; revision: number; action: Action }
  | { type: 'opt-out' }
  | { type: 'reminder' }
  | { type: 'handoff' }
  | { type: 'invalid'; code: string };
export type Transition = { state: State; effect: Effect | null };
export function initialState(): State {
  return { status: 'open', revision: 0, reminderSent: false, proposal: null };
}
function parseAction(kind: Action['kind'], payload: unknown, now: Date): { action: Action } | { code: string } {
  if (kind === 'reattempt') {
    const result = validateReattempt(payload, now);
    return result.ok ? { action: { kind, payload: result.value } } : { code: result.code };
  }
  if (kind === 'address') {
    const result = validateAddress(payload);
    return result.ok ? { action: { kind, payload: result.value } } : { code: result.code };
  }
  if (kind === 'payment-mode' && payload !== null && typeof payload === 'object' && !Array.isArray(payload) && (payload as Record<string, unknown>).mode === 'prepaid')
    return { action: { kind, payload: { mode: 'prepaid' } } };
  if (kind === 'rto' && typeof payload === 'string' && payload.trim().length > 0 && payload.trim().length <= 200)
    return { action: { kind, payload: { reason: payload.trim() } } };
  return { code: 'INVALID_ACTION' };
}
export function transition(state: State, event: Event, now: Date, serviceablePincode?: string): Transition {
  if (state.status === 'opted-out') return { state, effect: null };
  if (state.addressDraft && (event.type==='stop' || event.type==='handoff' ||
      (event.type==='reminder' && state.reminderSent))) {
    state={...state};
    delete state.addressDraft;
  }
  if (event.type === 'stop') {
    return { state: { ...state, status: 'opted-out', proposal: null, revision: state.revision + 1 }, effect: { type: 'opt-out' } };
  }
  if (state.status === 'resolved' || state.status === 'handoff') return { state, effect: null };
  if (event.type === 'complete') {
    if (state.status !== 'authorized' || event.revision !== state.revision || (event.success !== true && event.success !== false)) return { state, effect: null };
    return { state: { ...state, status: event.success ? 'resolved' : 'handoff', proposal: null }, effect: event.success ? null : { type: 'handoff' } };
  }
  if (state.status === 'authorized') return { state, effect: null };
  if (event.type === 'handoff') return { state: { ...state, status: 'handoff', proposal: null }, effect: { type: 'handoff' } };
  if (event.type === 'reminder') {
    if (state.reminderSent) return { state: { ...state, status: 'handoff', proposal: null }, effect: { type: 'handoff' } };
    return { state: { ...state, reminderSent: true }, effect: { type: 'reminder' } };
  }
  if (event.type === 'details') {
    if (state.revision !== event.expectedRevision) return { state, effect:null };
    const cleared: State = { ...state, status:'open', revision:state.revision+1, proposal:null };
    delete cleared.pendingDate;
    delete cleared.addressDraft;
    if (event.addressDraft) return {state:{...cleared,addressDraft:event.addressDraft},effect:{type:'invalid',code:'INVALID_PINCODE'}};
    if (!event.date) return { state:cleared,effect:null };
    const check=validateReattempt({date:event.date,slot:'morning'},now);
    if (!check.ok) return {state:cleared,effect:{type:'invalid',code:check.code}};
    return {state:{...cleared,pendingDate:event.date},effect:null};
  }
  if (event.type === 'propose') {
    if (event.expectedRevision !== undefined && event.expectedRevision !== state.revision) return { state, effect: null };
    state = {...state};
    delete state.pendingDate;
    delete state.addressDraft;
    const revision = state.revision + 1;
    const parsed = parseAction(event.kind, event.payload, now);
    if ('code' in parsed) return { state: { ...state, status: 'open', proposal: null, revision }, effect: { type: 'invalid', code: parsed.code } };
    return { state: { ...state, status: 'confirming', proposal: parsed.action, revision }, effect: { type: 'confirm', revision, action: parsed.action } };
  }
  if (event.type === 'confirm' && state.status === 'confirming' && state.proposal && event.revision === state.revision) {
    if (event.yes !== true && event.yes !== false) return { state, effect: null };
    if (event.yes === false) return { state: { ...state, status: 'open', proposal: null, revision: state.revision + 1 }, effect: null };
    const action = state.proposal;
    const valid = action.kind === 'reattempt' ? validateReattempt(action.payload, now) : null;
    const code = valid && !valid.ok ? valid.code : action.kind === 'address' && serviceablePincode !== action.payload.pincode ? 'PINCODE_NOT_VERIFIED' : null;
    if (code) return { state: { ...state, status: 'open', proposal: null, revision: state.revision + 1 }, effect: { type: 'invalid', code } };
    return { state: { ...state, status: 'authorized' }, effect: { type: 'dispatch', revision: state.revision, action } };
  }
  return { state, effect: null };
}
