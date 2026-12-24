import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { initialState, transition } from '../ndr/decision.ts';
import type { Event, State, Effect } from '../ndr/decision.ts';
import { WriteLedger } from './write-ledger.ts';
import type { WriteRef, WriteClaim } from './write-ledger.ts';

// Internal primitive: tenant and explicit intent must already be authenticated.
// All workers must coordinate claims with this conversation row; STOP cannot undo
// an already transmitted request. Reconcile in-flight/uncertain writes before replay.
// State and write payload may contain PII; protect access, encryption and retention.
function identity(tenant: string, awb: string): boolean {
  return typeof tenant === 'string' && tenant.length > 0 && tenant.length <= 128 && tenant.trim() === tenant &&
    typeof awb === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(awb);
}
function validId(id: string): boolean {
  return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}
export type TimelineEntry = { id: string; revision: number; status: State['status']; event_type: Event['type']; effect_type: Effect['type'] | null; action_kind: string | null; occurred_at: Date };
export type Applied = { state: State; effect: Effect | null; write: WriteRef | null; unsettled: boolean };
export class ConversationStore {
  private readonly pool: Pool;
  constructor(pool: Pool) { this.pool = pool; }
  async create(tenant: string, awb: string): Promise<string> {
    if (!identity(tenant, awb)) throw new Error('Invalid conversation identity');
    const id = randomUUID();
    const result = await this.pool.query('INSERT INTO conversations (id, tenant_id, awb, state) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT DO NOTHING RETURNING id', [id, tenant, awb, JSON.stringify(initialState())]);
    if (!result.rows[0]) throw new Error('Conversation already exists');
    return id;
  }
  // Metadata only; access control is the caller's responsibility.
  async timeline(tenant: string, id: string, limit = 100, beforeId?: string): Promise<TimelineEntry[]> {
    if (!identity(tenant, 'VALID') || !validId(id) || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid timeline query');
    if (beforeId !== undefined && (typeof beforeId !== 'string' || !/^[1-9][0-9]{0,18}$/u.test(beforeId) || BigInt(beforeId) > 9223372036854775807n)) throw new Error('Invalid timeline cursor');
    const result = await this.pool.query<TimelineEntry>('SELECT id::text, revision, status, event_type, effect_type, action_kind, occurred_at FROM conversation_events WHERE tenant_id = $1 AND conversation_id = $2 AND ($4::bigint IS NULL OR id < $4::bigint) ORDER BY id DESC LIMIT $3', [tenant, id, limit, beforeId ?? null]);
    return result.rows;
  }
  // All workers must use this path, after acquiring the shared dispatch gate.
  // STOP before this claim cancels pending writes; STOP after it flags an
  // in-flight write for reconciliation and cannot retract a request.
  async claimPending(tenant: string, id: string, operationId: string, leaseMs = 180000): Promise<WriteClaim | null> {
    if (!identity(tenant, 'VALID') || !validId(id) || !validId(operationId) || !Number.isInteger(leaseMs) || leaseMs < 10000 || leaseMs > 600000) throw new Error('Invalid claim');
    const client = await this.pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      const found = await client.query<{ state: State; awb: string }>('SELECT state, awb FROM conversations WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenant, id]);
      const row = found.rows[0];
      if (!row) throw new Error('Conversation not found');
      const state = row.state;
      const action = state.status === 'opted-out' ? 'opt-out' : state.status === 'authorized' ? state.proposal?.kind : null;
      const payload = action === 'opt-out' ? {} : state.proposal?.payload;
      let claimed: WriteClaim | null = null;
      if (action && payload) {
        const eligible = await client.query('SELECT id FROM confirmed_write_operations WHERE tenant_id = $1 AND id = $2 AND awb = $3 AND decision_id = $4 AND action = $5 AND payload = $6::jsonb AND state = $7 FOR UPDATE', [tenant, operationId, row.awb, `${id}:${state.revision}`, action, JSON.stringify(payload), 'pending']);
        if (eligible.rowCount === 1) claimed = await new WriteLedger(client).claimPending(tenant, operationId, leaseMs);
      }
      await client.query('COMMIT');
      return claimed;
    } catch (error) {
      broken = true;
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release(broken);
    }
  }
  async apply(tenant: string, id: string, event: Event, now: Date, serviceablePincode?: string): Promise<Applied> {
    if (!identity(tenant, 'VALID') || !validId(id) || !Number.isFinite(now.getTime())) throw new Error('Invalid conversation identity');
    const client = await this.pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      const found = await client.query<{ state: State; awb: string }>('SELECT state, awb FROM conversations WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenant, id]);
      if (!found.rows[0]) throw new Error('Conversation not found');
      const { state, effect } = transition(found.rows[0].state, event, now, serviceablePincode);
      const json = JSON.stringify(state);
      if (Buffer.byteLength(json, 'utf8') > 12000) throw new Error('Conversation state too large');
      let write: WriteRef | null = null;
      let unsettled = false;
      if (effect?.type === 'opt-out') {
        await client.query("UPDATE confirmed_write_operations SET state = 'failed', last_error_code = 'rejected', updated_at = clock_timestamp() WHERE tenant_id = $1 AND decision_id LIKE $2 AND action <> 'opt-out' AND state = 'pending'", [tenant, `${id}:%`]);
        const open = await client.query<{ unsettled: boolean }>("SELECT EXISTS (SELECT 1 FROM confirmed_write_operations WHERE tenant_id = $1 AND decision_id LIKE $2 AND action <> 'opt-out' AND state IN ('in_flight', 'uncertain')) AS unsettled", [tenant, `${id}:%`]);
        unsettled = open.rows[0].unsettled;
      }
      if (effect?.type === 'dispatch' || effect?.type === 'opt-out') {
        write = await new WriteLedger(client).register({
          tenantId: tenant, decisionId: `${id}:${state.revision}`, awb: found.rows[0].awb,
          action: effect.type === 'opt-out' ? 'opt-out' : effect.action.kind,
          payload: effect.type === 'opt-out' ? {} : effect.action.payload,
        });
      }
      const updated = await client.query('UPDATE conversations SET state = $3::jsonb, updated_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2 AND state IS DISTINCT FROM $3::jsonb RETURNING id', [tenant, id, json]);
      if (updated.rowCount === 1 || effect !== null) {
        const action = effect?.type === 'confirm' || effect?.type === 'dispatch' ? effect.action.kind : null;
        await client.query('INSERT INTO conversation_events (tenant_id, conversation_id, revision, status, event_type, effect_type, action_kind) VALUES ($1, $2, $3, $4, $5, $6, $7)', [tenant, id, state.revision, state.status, event.type, effect?.type ?? null, action]);
      }
      await client.query('COMMIT');
      return { state, effect, write, unsettled };
    } catch (error) {
      broken = true;
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release(broken);
    }
  }
}
