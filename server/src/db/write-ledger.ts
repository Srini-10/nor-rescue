import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';

// Internal persistence primitive, not an authorization or confirmation boundary.
// Callers must validate the action, confirmation and tenant before registering.
export type WriteAction = 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out';
export type WriteState = 'pending' | 'in_flight' | 'uncertain' | 'succeeded' | 'failed';
export type ErrorCode = 'transport' | 'upstream' | 'expired' | 'rejected';
export type ConfirmedWrite = { tenantId: string; decisionId: string; awb: string; action: WriteAction; payload: Record<string, unknown> };
export type WriteRef = { id: string; idempotency_key: string; state: WriteState };
export type WriteClaim = WriteRef & { awb: string; action: WriteAction; payload: Record<string, unknown>; lease_token: string; attempts: number };

const actions: readonly string[] = ['reattempt', 'address', 'payment-mode', 'rto', 'opt-out'];
function bounded(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && value.trim() === value;
}
function serializePayload(payload: unknown): string {
  try {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    const json = JSON.stringify(payload);
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Buffer.byteLength(json, 'utf8') > 12000) throw new Error();
    return json;
  } catch {
    throw new Error('Invalid write payload');
  }
}

export class WriteLedger {
  private readonly pool: Pick<Pool, 'query'>;
  constructor(pool: Pick<Pool, 'query'>) { this.pool = pool; }
  async register(input: ConfirmedWrite): Promise<WriteRef> {
    if (![input.tenantId, input.decisionId, input.awb].every(bounded) || !actions.includes(input.action)) throw new Error('Invalid write identity');
    const json = serializePayload(input.payload);
    const result = await this.pool.query<WriteRef>(`
      INSERT INTO confirmed_write_operations (id, tenant_id, decision_id, awb, action, payload, idempotency_key)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
      ON CONFLICT (tenant_id, decision_id) DO UPDATE
      SET decision_id = confirmed_write_operations.decision_id
      WHERE confirmed_write_operations.awb = EXCLUDED.awb
        AND confirmed_write_operations.action = EXCLUDED.action
        AND confirmed_write_operations.payload = EXCLUDED.payload
      RETURNING id, idempotency_key, state`,
      [randomUUID(), input.tenantId, input.decisionId, input.awb, input.action, json, randomUUID()]);
    if (!result.rows[0]) throw new Error('Decision conflicts with existing write');
    return result.rows[0];
  }

  private async claim(tenantId: string, id: string, from: 'pending' | 'uncertain', leaseMs: number): Promise<WriteClaim | null> {
    if (!bounded(tenantId) || !/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(leaseMs) || leaseMs < 10000 || leaseMs > 600000) throw new Error('Invalid claim');
    const result = await this.pool.query<WriteClaim>(`
      UPDATE confirmed_write_operations
      SET state = 'in_flight', lease_token = $3, lease_until = clock_timestamp() + $4 * interval '1 millisecond',
          attempts = attempts + 1, updated_at = clock_timestamp()
      WHERE tenant_id = $1 AND id = $2 AND state = $5
      RETURNING id, idempotency_key, state, awb, action, payload, lease_token, attempts`,
      [tenantId, id, randomUUID(), leaseMs, from]);
    return result.rows[0] ?? null;
  }
  claimPending(tenantId: string, id: string, leaseMs = 180000): Promise<WriteClaim | null> {
    return this.claim(tenantId, id, 'pending', leaseMs);
  }
  // Only after reconciliation or verification of upstream idempotency and retention.
  claimUncertainForVerifiedReplay(tenantId: string, id: string, leaseMs = 180000): Promise<WriteClaim | null> {
    return this.claim(tenantId, id, 'uncertain', leaseMs);
  }
  async finish(tenantId: string, id: string, token: string, state: 'succeeded' | 'uncertain' | 'failed', code: ErrorCode | null): Promise<boolean> {
    if (!bounded(tenantId) || !/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(token)) throw new Error('Invalid completion');
    if (!['succeeded', 'uncertain', 'failed'].includes(state) || (state === 'succeeded' ? code !== null : !code || !['transport', 'upstream', 'expired', 'rejected'].includes(code))) throw new Error('Invalid completion');
    const result = await this.pool.query(`
      UPDATE confirmed_write_operations
      SET state = $4, last_error_code = $5, lease_token = NULL, lease_until = NULL, updated_at = clock_timestamp()
      WHERE tenant_id = $1 AND id = $2 AND lease_token = $3 AND state = 'in_flight' AND lease_until > clock_timestamp()
      RETURNING id`, [tenantId, id, token, state, code]);
    return result.rowCount === 1;
  }
  // An abandoned lease is uncertain, never automatically successful or safe to replay.
  async recoverExpired(tenantId: string): Promise<number> {
    if (!bounded(tenantId)) throw new Error('Invalid tenant');
    const result = await this.pool.query(`
      UPDATE confirmed_write_operations SET state = 'uncertain', last_error_code = 'expired',
        lease_token = NULL, lease_until = NULL, updated_at = clock_timestamp()
      WHERE tenant_id = $1 AND state = 'in_flight' AND lease_until <= clock_timestamp()`, [tenantId]);
    return result.rowCount ?? 0;
  }
  async get(tenantId: string, id: string): Promise<WriteRef | null> {
    if (!bounded(tenantId) || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid identity');
    const result = await this.pool.query<WriteRef>('SELECT id, idempotency_key, state FROM confirmed_write_operations WHERE tenant_id = $1 AND id = $2', [tenantId, id]);
    return result.rows[0] ?? null;
  }
}
