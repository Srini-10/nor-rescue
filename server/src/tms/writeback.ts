import type { AddressVault } from '../db/privacy.ts';
import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import { z } from 'zod';
import { ConversationStore } from '../db/conversation-store.ts';
import type { Operation, Outcome } from '../db/conversation-store.ts';
import { WriteLedger } from '../db/write-ledger.ts';
import { validateAddress, validateReattempt } from '../ndr/validation.ts';
import { openReport, report } from './report.ts';
import { sandboxObservation } from './observation.ts';
import type { TmsClient } from './client.ts';

// Local simulator contract only. Do not infer success from a shipment status,
// HTTP code, missing receipt, or a different action on the same AWB.
type IncidentOperation = Operation & { incident_id: string | null };
export const shipmentProof = z.object({
  awb: z.string(), incident_id: report.shape.incident_id,
  receipts: z.array(z.object({
    idempotency_key: z.string().min(1), action: z.enum(['address','reattempt','payment-mode','rto','opt-out']), payload: z.record(z.string(), z.unknown()),
    outcome: z.enum(['applied','rejected']),
  })),
});

export async function serviceable(tms: TmsClient, pin: string) {
  const result = z.object({ pincode: z.literal(pin), serviceable: z.literal(true) });
  return result.safeParse(await tms.getPincode(pin)).success;
}

function valid(op: Operation, now: Date) {
  switch (op.action) {
    case 'address': {
      const checked = validateAddress(op.payload);
      return checked.ok && isDeepStrictEqual(checked.value, op.payload);
    }
    case 'reattempt': {
      const checked = validateReattempt(op.payload, now);
      return checked.ok && isDeepStrictEqual(checked.value, op.payload);
    }
    case 'payment-mode': return isDeepStrictEqual(op.payload, { mode:'prepaid' });
    case 'rto': return isDeepStrictEqual(op.payload, { reason:'customer requested return' });
    case 'opt-out': return isDeepStrictEqual(op.payload, {});
  }
}

export class Writeback {
  private pool: Pool;
  private store: ConversationStore;
  private tenant: string;
  private tms: TmsClient;
  private now: () => Date;

  private vault?: AddressVault;
  constructor(pool: Pool, tenant: string, tms: TmsClient, now = () => new Date(), vault?: AddressVault) {
    this.vault = vault;
    this.pool = pool;
    this.store = new ConversationStore(pool,vault);
    this.tenant = tenant;
    this.tms = tms;
    this.now = now;
  }

  private async inspect(op: IncidentOperation): Promise<Outcome> {
    try {
      const raw = await this.tms.getShipment(op.awb);
      if (this.tms.contract === 'sandbox') {
        // Opt-out is shipment-wide and its positive flag is directly observable.
        // The sandbox timeline has no operation key or incident identifier.
        // Other actions cannot be attributed to this write from status alone.
        const optOut = z.object({awb:z.string(),opted_out:z.literal(true)}).safeParse(raw);
        return op.action === 'opt-out' && optOut.success && optOut.data.awb === op.awb
          ? 'succeeded' : 'uncertain';
      }
      const result = shipmentProof.safeParse(raw);
      if (!result.success || result.data.awb !== op.awb) return 'uncertain';
      // Opt-out applies to the entire shipment, including a newer incident.
      if (op.action !== 'opt-out' && (result.data.incident_id ?? null) !== op.incident_id) return 'uncertain';
      const receipts = result.data.receipts.filter(r => r.idempotency_key === op.idempotency_key);
      if (receipts.length !== 1 || receipts[0].action !== op.action ||
          !isDeepStrictEqual(receipts[0].payload, op.payload)) return 'uncertain';
      return receipts[0].outcome === 'applied' ? 'succeeded' : 'failed';
    } catch {
      return 'uncertain';
    }
  }

  async run(id: string, operationId: string) {
    const { rows: [op] } = await this.pool.query<IncidentOperation>(`
      SELECT w.*, c.incident_id FROM confirmed_write_operations w JOIN conversations c
        ON c.tenant_id=w.tenant_id AND c.awb=w.awb AND c.id::text=split_part(w.decision_id,':',1)
      WHERE c.tenant_id=$1 AND c.id=$2 AND w.id=$3`, [this.tenant,id,operationId]);
    if (!op) throw new Error('Operation unavailable');
    if (op.state !== 'pending' && op.state !== 'uncertain') return;
    const wire = op.action === 'address' && this.vault
      ? {...op,payload:this.vault.open(op.payload,this.tenant,op.awb,op.decision_id)} : op;
    if (op.state === 'uncertain') {
      const outcome = await this.inspect(wire);
      if (outcome !== 'uncertain') await this.store.settle(this.tenant,id,op,outcome);
      return;
    }
    if (op.state !== 'pending') return;

    // Never send a queued normal action against a closed, changed or opted-out
    // report. STOP remains independent of upstream read availability.
    let freshUntil = 0;
    if (op.action !== 'opt-out') {
      try {
        const row = await this.store.read(this.tenant,id);
        const current = await openReport(this.tms,op.awb);
        if (current && (current.incident_id ?? null) === (row.incident_id ?? null) && current.reason === row.reason && current.city === row.city && valid(wire,this.now())) {
          const deadline = performance.now() + 10000;
          if (op.action !== 'address' || await serviceable(this.tms,String(wire.payload.pincode))) {
            freshUntil = deadline;
          }
        }
      } catch { /* Missing positive verification leads to handoff. */ }
    }
    let token: string | undefined;
    let blocked = false;
    try {
      await this.tms.dispatchOnce(async () => {
        const claim = await this.store.claimPending(this.tenant,id,op.id);
        if (!claim) return null;
        token = claim.lease_token;
        blocked = claim.action !== op.action || claim.awb !== op.awb || claim.idempotency_key !== op.idempotency_key ||
          !isDeepStrictEqual(claim.payload,op.payload) || !valid(wire,this.now()) ||
          (op.action !== 'opt-out' && performance.now() >= freshUntil);
        return blocked ? null : {...claim,payload:wire.payload};
      });
    } catch {
      // If the gate failed before a claim, leave pending for the next sweep.
      // After a claim the request could have reached the TMS.
      if (!token) return;
    }
    if (!token) return;
    const outcome = blocked ? 'failed' : await this.inspect(wire);
    await this.store.settle(this.tenant,id,op,outcome,token);
  }

  // Operator checks are deliberately read-only upstream. Never pass a
  // user-selected operation into the pending-dispatch path.
  async reconcile(id:string) {
    const {rows}=await this.pool.query<IncidentOperation>(`
      SELECT w.*, c.incident_id FROM confirmed_write_operations w JOIN conversations c
      ON w.tenant_id=c.tenant_id AND w.awb=c.awb AND c.id::text=split_part(w.decision_id,':',1)
      WHERE c.tenant_id=$1 AND c.id=$2 AND w.state='uncertain'`,[this.tenant,id]);
    let settled=0;
    const observations = {matching:0,different:0,unavailable:0};
    for (const op of rows) {
      const wire=op.action==='address' && this.vault ?
        {...op,payload:this.vault.open(op.payload,this.tenant,op.awb,op.decision_id)} : op;
      let outcome:Outcome;
      if (this.tms.contract==='sandbox') {
        try {
          const raw=await this.tms.getShipment(wire.awb);
          observations[sandboxObservation(raw,wire.awb,wire.action,wire.payload)]++;
          const optOut=z.object({awb:z.string(),opted_out:z.literal(true)}).safeParse(raw);
          outcome=wire.action==='opt-out' && optOut.success && optOut.data.awb===wire.awb ? 'succeeded' : 'uncertain';
        } catch {
          observations.unavailable++;
          outcome='uncertain';
        }
      } else outcome=await this.inspect(wire);
      if (outcome!=='uncertain' && await this.store.settle(this.tenant,id,op,outcome)) settled++;
    }
    return this.tms.contract==='sandbox' ? {checked:rows.length,settled,observations} : {checked:rows.length,settled};
  }

  // Separate cursors reserve capacity for STOP even when normal writes or
  // inconclusive receipts have accumulated. A failed row never ends the pass.
  private cursors = { stop:'', pending:'', uncertain:'' };
  private async batch(queue: keyof Writeback['cursors'], limit:number) {
    const { rows } = await this.pool.query<{ id: string; conversation_id: string }>(`
      SELECT w.id, c.id AS conversation_id FROM confirmed_write_operations w JOIN conversations c
        ON c.tenant_id=w.tenant_id AND c.awb=w.awb AND c.id::text=split_part(w.decision_id,':',1)
      WHERE w.tenant_id=$1 AND w.id::text>$2 AND w.state=$3
        AND ($4::text='uncertain' OR ($4='stop' AND w.action='opt-out') OR ($4='pending' AND w.action<>'opt-out'))
      ORDER BY w.id::text LIMIT $5`,[this.tenant,this.cursors[queue],queue==='uncertain'?'uncertain':'pending',queue,limit]);
    let failed=0;
    for (const row of rows) {
      this.cursors[queue]=row.id;
      try { await this.run(row.conversation_id,row.id); }
      catch { failed++; }
    }
    if (rows.length<limit) this.cursors[queue]='';
    return failed;
  }
  async sweep() {
    await new WriteLedger(this.pool).recoverExpired(this.tenant);
    let failures = await this.batch('stop', 10);
    failures += await this.batch('pending', 10);
    failures += await this.batch('uncertain', 5);
    if (failures) throw new Error('Some writes require review');
  }
}
