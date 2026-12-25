import type { AddressVault } from './privacy.ts';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { initialState, transition } from '../ndr/decision.ts';
import type { Event, State, Effect } from '../ndr/decision.ts';
import { opening, reminder, reply, type Language, type Reason } from '../ndr/messages.ts';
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
export type Context = { reason: Reason; language: Language; city: string; incident_id?: string; created_at?: string };
export type Snapshot = Context & { state: State; awb: string; operator_owned: boolean; owner_id: string | null; offered_revision: number | null; due_at: Date | null };
export type Operation = WriteRef & { action: WriteClaim['action']; payload: WriteClaim['payload']; awb: string; decision_id: string };
export type Outcome = 'succeeded' | 'failed' | 'uncertain';

export class ConversationStore {
  private readonly pool: Pool;
  private readonly vault?: AddressVault;
  constructor(pool: Pool, vault?: AddressVault) { this.pool = pool; this.vault = vault; }

  private unpack(row: Snapshot, tenant: string, id: string) {
    const {state,awb} = row;
    if (state.proposal?.kind !== 'address' || !this.vault) return state;
    const payload = this.vault.open(state.proposal.payload,tenant,awb,id+':'+state.revision);
    return { ...state, proposal:{ ...state.proposal, payload } };
  }
  async create(tenant: string, awb: string, context?: Context): Promise<string> {
    const id = await this.createIfAbsent(tenant,awb,context);
    if (!id) throw new Error('Conversation already exists');
    return id;
  }
  async createIfAbsent(tenant: string, awb: string, context?: Context): Promise<string | null> {
    if (!identity(tenant, awb)) throw new Error('Invalid conversation identity');
    const id = randomUUID();
    return this.transaction(async client => {
      await client.query('INSERT INTO shipment_heads(tenant_id,awb) VALUES ($1,$2) ON CONFLICT DO NOTHING',[tenant,awb]);
      const { rows:[head] } = await client.query('SELECT current_id FROM shipment_heads WHERE tenant_id=$1 AND awb=$2 FOR UPDATE',[tenant,awb]);
      if (head.current_id) {
        const { rows:[old] } = await client.query('SELECT state,incident_id,ndr_started_at FROM conversations WHERE tenant_id=$1 AND id=$2 FOR NO KEY UPDATE',[tenant,head.current_id]);
        if (old.state.status !== 'resolved' || !old.incident_id || !context?.incident_id || !context.created_at ||
            !old.ndr_started_at || !(Date.parse(context.created_at)>new Date(old.ndr_started_at).getTime())) return null;
      }
      const result = await client.query(`
        INSERT INTO conversations (id,tenant_id,awb,state,reason,language,city,incident_id,ndr_started_at,due_at)
        VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,CASE WHEN $5::text IS NOT NULL THEN clock_timestamp()+interval '15 minutes' END)
        ON CONFLICT DO NOTHING RETURNING id`,[id,tenant,awb,JSON.stringify(initialState()),context?.reason,context?.language,
          context?.city,context?.incident_id,context?.created_at]);
      if (!result.rowCount) return null;
      await client.query('UPDATE shipment_heads SET current_id=$3 WHERE tenant_id=$1 AND awb=$2',[tenant,awb,id]);
      if (context) await client.query("INSERT INTO rescue_activity (tenant_id,conversation_id,source,kind) VALUES ($1,$2,'assistant','opening')",[tenant,id]);
      if (context) {
        await client.query("INSERT INTO synthetic_inbox (tenant_id,conversation_id,source,template) VALUES ($1,$2,'assistant','opening')",[tenant,id]);
        await client.query('UPDATE conversations SET contacted_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2',[tenant,id]);
      }
      return id;
    });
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
    return this.locked(tenant, id, async (client, row) => {
      const state = row.state;
      const action = state.status === 'opted-out' ? 'opt-out' : state.status === 'authorized' ? state.proposal?.kind : null;
      const payload = action === 'opt-out' ? {} : state.proposal?.payload;
      let claimed: WriteClaim | null = null;
      if (action && payload) {
        const eligible = await client.query('SELECT id FROM confirmed_write_operations WHERE tenant_id = $1 AND id = $2 AND awb = $3 AND decision_id = $4 AND action = $5 AND payload = $6::jsonb AND state = $7 FOR UPDATE', [tenant, operationId, row.awb, `${id}:${state.revision}`, action, JSON.stringify(payload), 'pending']);
        if (eligible.rowCount === 1) claimed = await new WriteLedger(client).claimPending(tenant, operationId, leaseMs);
      }
      return claimed;
    });
  }

  async read(tenant: string, id: string): Promise<Snapshot> {
    const result = await this.pool.query<Snapshot>('SELECT * FROM conversations WHERE tenant_id=$1 AND id=$2', [tenant,id]);
    if (!result.rows[0]?.reason) throw new Error('Conversation unavailable');
    const row = result.rows[0];
    return { ...row, state:this.unpack(row,tenant,id) };
  }

  // Conversation identities never change. NO KEY UPDATE serializes mutations
  // while allowing the ledger trigger's activity FK to take KEY SHARE during
  // recovery. A stronger lock can invert the conversation/ledger lock order.
  // Keep all network work outside transactions. Shipment-wide actions lock the head first.
  private async locked<T>(tenant: string, id: string, work: (client: PoolClient, row: Snapshot) => Promise<T>): Promise<T> {
    if (!identity(tenant, 'VALID') || !validId(id) || id !== id.toLowerCase()) throw new Error('Invalid conversation identity');
    return this.transaction(async client => {
      const found = await client.query<Snapshot>('SELECT * FROM conversations WHERE tenant_id=$1 AND id=$2 FOR NO KEY UPDATE', [tenant,id]);
      if (!found.rows[0]) throw new Error('Conversation not found');
      return work(client, found.rows[0]);
    });
  }

  private async transaction<T>(work: (client:PoolClient)=>Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { broken = true; }
      throw error;
    } finally {
      client.release(broken);
    }
  }

  async apply(tenant: string, id: string, event: Event, now: Date, serviceablePincode?: string): Promise<Applied> {
    return this.locked(tenant,id,(client,row) => this.change(client,row,tenant,id,event,now,serviceablePincode));
  }

  private async change(client: PoolClient, row: Snapshot, tenant: string, id: string, event: Event, now: Date, serviceablePincode?: string): Promise<Applied> {
    if (!Number.isFinite(now.getTime())) throw new Error('Invalid clock');
    // STOP and takeover can discard a proposal even if its encryption key is unavailable.
    const previous = event.type === 'confirm' ? this.unpack(row,tenant,id) : row.state;
    const { state, effect } = transition(previous, event, now, serviceablePincode);
    const secured = this.vault && state.proposal?.kind === 'address' && (effect?.type === 'confirm' || effect?.type === 'dispatch')
      ? this.vault.seal(state.proposal.payload,tenant,row.awb,id+':'+state.revision) : undefined;
    // An ignored stale confirmation returns the decoded previous state.
    // Reuse the stored ciphertext so even a no-op cannot persist plaintext.
    const stored = previous !== row.state && state===previous ? row.state : state;
    const json = JSON.stringify(secured ? {...state,proposal:{kind:'address',payload:secured}} : stored);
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
        tenantId: tenant, decisionId: `${id}:${state.revision}`, awb: row.awb,
        action: effect.type === 'opt-out' ? 'opt-out' : effect.action.kind,
        payload: effect.type === 'opt-out' ? {} : secured ?? effect.action.payload,
      });
    }
    const updated = await client.query('UPDATE conversations SET state = $3::jsonb, updated_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2 AND state IS DISTINCT FROM $3::jsonb RETURNING id', [tenant, id, json]);
    if (updated.rowCount === 1 || effect !== null) {
      const action = effect?.type === 'confirm' || effect?.type === 'dispatch' ? effect.action.kind : null;
      await client.query('INSERT INTO conversation_events (tenant_id, conversation_id, revision, status, event_type, effect_type, action_kind) VALUES ($1, $2, $3, $4, $5, $6, $7)', [tenant, id, state.revision, state.status, event.type, effect?.type ?? null, action]);
    }
    return { state, effect, write, unsettled };
  }

  // Turn parsing may have raced a correction or takeover during a pincode lookup.
  async accept(tenant: string, id: string, observed: State, event: Event | null, now: Date, pin?: string) {
    return this.locked(tenant, id, async (client, row) => {
      const { state } = row;
      if (state.status === 'opted-out') return null;
      if (event?.type !== 'stop' && (state.revision !== observed.revision || state.status !== observed.status ||
        !['open','confirming'].includes(state.status))) return null;
      if (event?.type === 'confirm' && (row.offered_revision !== state.revision || observed.revision !== event.revision)) return null;
      if (!event && state.status === 'confirming') event = { type:'handoff' };
      const kind = event?.type === 'details' ? 'unknown' : event?.type === 'confirm' && !event.yes ? 'reject' : event?.type ?? 'unknown';
      await client.query(`INSERT INTO rescue_activity (tenant_id,conversation_id,source,kind,action)
        VALUES ($1,$2,'customer',$3,$4)`, [tenant,id,kind,event?.type === 'propose' ? event.kind : null]);
      const applied = event ? await this.change(client,row,tenant,id,event,now,pin)
        : { state, effect: null, write: null, unsettled: false };
      const waiting = ['open','confirming'].includes(applied.state.status);
      await client.query(`UPDATE conversations SET updated_at=clock_timestamp(),
        offered_revision=NULL, due_at=CASE WHEN $3 THEN clock_timestamp()+interval '15 minutes' END
        WHERE tenant_id=$1 AND id=$2`, [tenant,id,waiting]);
      return applied;
    });
  }

  async reply(tenant: string, id: string, observed: State, kind: string) {
    return this.locked(tenant,id,async (client,row) => {
      if (row.operator_owned || row.state.status === 'opted-out' || row.state.revision !== observed.revision ||
          row.state.status !== observed.status) return false;
      if (kind === 'confirm') {
        await client.query('UPDATE conversations SET offered_revision=$3 WHERE tenant_id=$1 AND id=$2',[tenant,id,observed.revision]);
      }
      await client.query(`INSERT INTO rescue_activity (tenant_id,conversation_id,source,kind,action)
        VALUES ($1,$2,'assistant',$3,$4)`, [tenant,id,kind,row.state.proposal?.kind]);
      return true;
    });
  }

  async stop(tenant: string, originalId: string, now: Date) {
    return this.transaction(async client => {
      const {rows:[head]} = await client.query(`SELECT current_id FROM shipment_heads WHERE tenant_id=$1
        AND awb=(SELECT awb FROM conversations WHERE tenant_id=$1 AND id=$2) FOR UPDATE`,[tenant,originalId]);
      if (!head) throw new Error('Conversation unavailable');
      const id = head.current_id;
      const {rows:[row]} = await client.query<Snapshot>('SELECT * FROM conversations WHERE tenant_id=$1 AND id=$2 FOR NO KEY UPDATE',[tenant,id]);
      if (!row?.reason) throw new Error('Conversation unavailable');
      if (row.state.status !== 'opted-out') {
        await client.query("INSERT INTO rescue_activity (tenant_id,conversation_id,source,kind) VALUES ($1,$2,'customer','stop')",[tenant,id]);
        await client.query('UPDATE conversations SET due_at=NULL, offered_revision=NULL WHERE tenant_id=$1 AND id=$2',[tenant,id]);
      }
      return { ...await this.change(client,row,tenant,id,{type:'stop'},now), id };
    });
  }

  async recordHandoffReply(tenant:string,id:string) {
    return this.locked(tenant,id,async (client,row)=>{
      if (row.state.status!=='handoff') return;
      await client.query("INSERT INTO rescue_activity (tenant_id,conversation_id,source,kind) VALUES ($1,$2,'customer','unknown')",[tenant,id]);
      await client.query('UPDATE conversations SET updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2',[tenant,id]);
    });
  }

  async takeover(tenant: string, id: string, actor = 'local') {
    return this.locked(tenant,id, async (client,row) => {
      if (row.operator_owned || !['open','confirming','handoff'].includes(row.state.status)) return false;
      await this.change(client,row,tenant,id,{type:'handoff'},new Date());
      await client.query('UPDATE conversations SET operator_owned=true, owner_id=$3, due_at=NULL, updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2',[tenant,id,actor]);
      await client.query("INSERT INTO rescue_activity (tenant_id,conversation_id,source,kind,actor_id) VALUES ($1,$2,'operator','takeover',$3)",[tenant,id,actor]);
      return true;
    });
  }

  // Template-only local drafts. Never accept arbitrary text or mark it delivered.
  async prepareReply(tenant: string, id: string, kind: 'clarify' | 'review', actor = 'local') {
    return this.locked(tenant,id,async (client,row) => {
      if (!row.operator_owned || row.owner_id !== actor || row.state.status !== 'handoff' || !row.language) return null;
      await client.query(`INSERT INTO rescue_activity (tenant_id,conversation_id,source,kind,actor_id)
        VALUES ($1,$2,'operator',$3,$4)`,[tenant,id,kind,actor]);
      return reply(row.language,kind);
    });
  }

  async deliverTemplate(tenant:string,id:string,kind:'clarify'|'review',actor:string) {
    return this.locked(tenant,id,async (client,row)=>{
      if (!row.operator_owned || row.owner_id!==actor || row.state.status!=='handoff') return false;
      const result = await client.query(`INSERT INTO synthetic_inbox (tenant_id,conversation_id,source,template,actor_id)
        SELECT $1,$2,'operator',$3,$4 WHERE EXISTS (
          SELECT 1 FROM rescue_activity WHERE tenant_id=$1 AND conversation_id=$2 AND source='operator' AND kind=$3 AND actor_id=$4
        ) ON CONFLICT DO NOTHING RETURNING id`,[tenant,id,kind,actor]);
      return result.rowCount===1;
    });
  }

  async inbox(tenant:string,id:string) {
    const {rows}=await this.pool.query(`SELECT i.source,i.template,i.delivered_at,c.language,c.reason
      FROM synthetic_inbox i JOIN conversations c ON i.tenant_id=c.tenant_id AND i.conversation_id=c.id
      WHERE i.tenant_id=$1 AND i.conversation_id=$2 ORDER BY i.id`,[tenant,id]);
    return rows.map(r=>({ source:r.source, at:r.delivered_at, text:r.template==='opening' ? opening(r.language,r.reason) :
      r.template==='reminder' ? reminder(r.language) : reply(r.language,r.template) }));
  }

  // Purge only settled address payloads. Keep key and state for duplicate detection.
  async retireAddresses(tenant:string,cutoff:Date) {
    const result = await this.pool.query(`UPDATE confirmed_write_operations SET payload='{}'::jsonb
      WHERE tenant_id=$1 AND action='address' AND state IN ('succeeded','failed')
        AND updated_at<$2 AND payload<>'{}'::jsonb`,[tenant,cutoff]);
    return result.rowCount;
  }

  async due(tenant: string, id: string, now: Date) {
    return this.locked(tenant,id, async (client,row) => {
      if (!row.due_at || row.due_at > now || !['open','confirming'].includes(row.state.status)) return null;
      const result = await this.change(client,row,tenant,id,{ type:'reminder' },now);
      const template = result.effect?.type === 'reminder' ? 'reminder' : 'handoff';
      await client.query("INSERT INTO synthetic_inbox (tenant_id,conversation_id,source,template) VALUES ($1,$2,'assistant',$3) ON CONFLICT DO NOTHING",[tenant,id,template]);
      await client.query("INSERT INTO rescue_activity (tenant_id,conversation_id,source,kind) VALUES ($1,$2,'assistant',$3)",[tenant,id,template]);
      await client.query(`UPDATE conversations SET due_at=CASE WHEN $3 THEN $4::timestamptz+interval '15 minutes' END
        WHERE tenant_id=$1 AND id=$2`,[tenant,id,result.effect?.type === 'reminder',now]);
      return result;
    });
  }

  // A delayed receipt may settle an old write after STOP, but can never undo STOP.
  async settle(tenant: string, id: string, op: Operation, outcome: Outcome, token?: string) {
    return this.locked(tenant,id,async (client,row) => {
      if (row.awb !== op.awb || !op.decision_id.startsWith(id + ':')) return false;
      const updated = await client.query(`UPDATE confirmed_write_operations SET state=$4,
        lease_token=NULL, lease_until=NULL, updated_at=clock_timestamp(),
        last_error_code=CASE WHEN $4='failed' THEN 'rejected' WHEN $4='uncertain' THEN 'upstream' END
        WHERE tenant_id=$1 AND id=$2 AND decision_id=$3 AND awb=$5 AND idempotency_key=$6
        AND action=$7 AND payload=$8::jsonb AND (
          (state='in_flight' AND lease_token=$9 AND lease_until>clock_timestamp()) OR
          (state='uncertain' AND $9::uuid IS NULL AND $4<>'uncertain'))`,
        [tenant,op.id,op.decision_id,outcome,op.awb,op.idempotency_key,op.action,JSON.stringify(op.payload),token]);
      if (!updated.rowCount) return false;
      if (outcome !== 'uncertain' && op.decision_id === `${id}:${row.state.revision}` && row.state.status === 'authorized') {
        if (outcome === 'succeeded') {
          await client.query('UPDATE conversations SET resolved_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2',[tenant,id]);
        }
        await this.change(client,row,tenant,id,{type:'complete',revision:row.state.revision,success:outcome === 'succeeded'},new Date());
      }
      return true;
    });
  }
}
