import { recordOutcome } from './metrics.ts';
import { AddressVault } from './db/privacy.ts';
import { randomBytes } from 'node:crypto';
import { classifyControl } from './ndr/control.ts';
import type { Pool } from 'pg';
import { openReport, normalizeReport } from './tms/report.ts';
import { ConversationStore } from './db/conversation-store.ts';
import type { Snapshot } from './db/conversation-store.ts';
import { matches } from './http/auth.ts';
import type { EvalService } from './http/eval-app.ts';
import { interpretCustomer } from './ndr/interpret.ts';
import { incompleteAddress } from './ndr/address-parser.ts';
import { guide, type Guidance, askSlot, confirmation, opening, reply } from './ndr/messages.ts';
import type { Reply } from './ndr/messages.ts';
import { TmsClient, type Dispatcher } from './tms/client.ts';
import { serviceable, Writeback } from './tms/writeback.ts';

type Config = {
  addressKey?: Buffer; pool: Pool; tenant: string; key: string; transport: typeof fetch;
  dispatcher: Dispatcher; now?: () => Date; contract?: 'simulator' | 'sandbox';
};
const silent = () => ({ messages: [] });
const answer = (text: string) => ({ messages: [{ text }] });

export function createRescue(config: Config) {
  const { pool, tenant, key, transport, dispatcher, now = () => new Date() } = config;
  if (!transport || !dispatcher || !key || !tenant) throw new Error('Missing rescue configuration');
  const tms = new TmsClient(key,{ fetch:transport, dispatcher, contract:config.contract });
  const vault = new AddressVault(config.addressKey ?? randomBytes(32));
  const store = new ConversationStore(pool,vault);
  const worker = new Writeback(pool,tenant,tms,now,vault);

  async function start(input: { awb: string; tms_api_key: string }) {
    if (!matches(key,input.tms_api_key)) throw new Error('Shipment unavailable');
    const context = await openReport(tms,input.awb);
    if (!context) throw new Error('Shipment unavailable');
    const id = await store.create(tenant,input.awb,context);
    return { conversation_id:id, ...answer(opening(context.language,context.reason)) };
  }

  async function respond(id: string, row: Snapshot, kind: Reply | 'confirm', prompt?:Guidance) {
    const text = prompt ? guide(row.language,prompt) : kind === 'confirm' ? confirmation(row.language,row.state.proposal!) :
      kind === 'clarify' && row.state.pendingDate ? askSlot(row.language,row.state.pendingDate) : reply(row.language,kind);
    if (text.length > 2000) throw new Error('Reply too long');
    return await store.reply(tenant,id,row.state,kind) ? answer(text) : silent();
  }

  async function turn(id: string, text: string) {
    if (!text.trim() || text.length > 2000) throw new Error('Invalid input');
    if (classifyControl(text) === 'stop') {
      const stopped = await store.stop(tenant,id,now());
      if (stopped.write) await worker.run(stopped.id,stopped.write.id);
      return silent();
    }
    const row = await store.read(tenant,id);
    const { state, reason, city } = row;
    let prompt:Guidance|undefined;
    let event = interpretCustomer(state,text,reason,city,now());
    if (event?.type !== 'stop') {
      if (state.status==='handoff') await store.recordHandoffReply(tenant,id);
      if (!['open','confirming'].includes(state.status)) return silent();
      if (event?.type === 'confirm' && row.offered_revision !== state.revision) return silent();
      const explicitReturn=event?.type==='propose' && event.kind==='rto';
      const normalized=text.normalize('NFKC').trim();
      const correction=/^(?:(?:sorry|माफ़ कीजिए|மன்னிக்கவும்)[, ]+)?(?:it is |pin(?:code)?\s*:?\s*)?(\d{6})(?: hai| है)?[.!।]?$/iu.exec(normalized);
      const draft=reason==='ADDRESS_ISSUE' && !event && text.length<=1500 ? incompleteAddress(text,city) : null;
      if (/\b(?:operator|agent|human|refuse|idiots?|stupid|fuck|abuse|useless|go to hell|stop wasting my time|bekaar|pagal)\b|बेकार|परेशान मत करो|மனிதர்|பயனற்றவர்கள்|தொல்லை செய்யாதீர்கள்/iu.test(text)) {
        event={type:'handoff'};
      } else if (state.status==='open' && /\b(?:refund|discount)\b|छूट|रिफंड|தள்ளுபடி/iu.test(text)) {
        prompt='options';
        event={type:'details',date:null,expectedRevision:state.revision};
      } else if (state.status==='open' && state.addressDraft && correction) {
        const payload=vault.completeDraft(state.addressDraft,correction[1],tenant,row.awb,id+':'+state.revision);
        event={type:'propose',kind:'address',payload,expectedRevision:state.revision};
      } else if (draft) {
        prompt='pin';
        event={type:'details',date:null,expectedRevision:state.revision,
          addressDraft:vault.sealDraft(draft,tenant,row.awb,id+':'+(state.revision+1))};
      } else if ((!explicitReturn && /\b(?:do not want|don't want)\b|नहीं चाहिए|வேண்டாம்/iu.test(text)) ||
          (event?.type === 'propose' && event.kind === 'payment-mode' && reason !== 'COD_NOT_READY') ||
          (!event && (reason === 'CUSTOMER_REFUSED' || state.status === 'confirming'))) event = { type:'handoff' };
      else if (!event && reason==='CUSTOMER_NOT_REACHABLE') prompt='redirect';
      else if (!event && state.addressDraft) event={type:'details',date:null,expectedRevision:state.revision};
      if (event?.type === 'propose' && event.kind === 'address' && text.length > 1500) event = {type:'handoff'};
    }
    let pin: string | undefined;
    if (event?.type === 'confirm' && event.yes && state.proposal?.kind === 'address') {
      const target = state.proposal.payload.pincode;
      try { if (await serviceable(tms,target)) pin = target; }
      catch { event = {type:'handoff'}; }
    }
    const applied = await store.accept(tenant,id,state,event,now(),pin);
    if (!applied) return silent();
    if (applied.write) {
      await worker.run(id,applied.write.id);
      if (event?.type === 'stop') return silent();
      const current = await store.read(tenant,id);
      if (current.state.status === 'opted-out') return silent();
      return respond(id,current,current.state.status === 'resolved' ? 'confirmed' :
        current.state.status === 'handoff' ? 'handoff' : 'review');
    }
    const effect = applied.effect?.type;
    return respond(id,{ ...row, state:applied.state },
      effect === 'confirm' || effect === 'invalid' || effect === 'handoff' ? effect : 'clarify',prompt);
  }

  // Only consume validated open reports. The locked shipment head
  // makes repeated pages and concurrent pollers safe, including after STOP.
  async function poll() {
    const counts = { created:0, existing:0, skipped:0 };
    for await (const page of tms.openNdrPages()) {
      if (!Array.isArray(page.data) || page.data.length > 50) throw new Error('Invalid NDR page');
      for (const item of page.data) {
        // Existing sandbox incidents need no additional shipment lookup.
        if (tms.contract === 'sandbox' && item && typeof item === 'object' &&
            typeof item.awb === 'string' && typeof item.ndr_id === 'string') {
          const existing = await pool.query('SELECT id FROM conversations WHERE tenant_id=$1 AND awb=$2 AND incident_id=$3',
            [tenant,item.awb,item.ndr_id]);
          if (existing.rows.length) { counts.existing++; continue; }
        }
        const parsed = await normalizeReport(tms,item,true);
        if (!parsed) { counts.skipped++; continue; }
        const id = await store.createIfAbsent(tenant,parsed.awb,parsed);
        if (id) counts.created++;
        else counts.existing++;
      }
    }
    return counts;
  }

  let outcomeCursor = '';
  async function outcomes() {
    const result = await pool.query<{id:string;awb:string;incident_id:string}>(`
      SELECT id,awb,incident_id FROM conversations WHERE tenant_id=$1 AND incident_id IS NOT NULL
        AND resolved_at IS NOT NULL AND delivery_outcome IS NULL AND id::text>$2 ORDER BY id::text LIMIT 10`,
        [tenant,outcomeCursor]);
    let recorded=0;
    for (const row of result.rows) {
      outcomeCursor=row.id;
      const shipment=await tms.getShipment(row.awb);
      if (!shipment || typeof shipment!=='object' || !('awb' in shipment) || shipment.awb!==row.awb ||
          !('incident_id' in shipment) || shipment.incident_id!==row.incident_id) continue;
      if (await recordOutcome(pool,tenant,shipment)) recorded++;
    }
    if (result.rows.length<10) outcomeCursor='';
    return recorded;
  }

  // Use a fixed cutoff and a keyset cursor. A stale row cannot trap a sweep
  // and newly due reminders cannot turn into handoffs within the same pass.
  async function deadlines() {
    const cutoff = now();
    let cursor = '';
    let processed = 0, failed = 0;
    for (;;) {
      const { rows } = await pool.query<{id:string}>(`SELECT id FROM conversations
        WHERE tenant_id=$1 AND due_at<=$2 AND id::text>$3
          AND state->>'status' IN ('open','confirming')
        ORDER BY id::text LIMIT 100`,[tenant,cutoff,cursor]);
      for (const {id} of rows) {
        cursor=id;
        try {
          if (await store.due(tenant,id,cutoff)) processed++;
        } catch { failed++; }
      }
      if (rows.length<100) break;
    }
    if (failed) throw new Error('Some due conversations require retry');
    return processed;
  }

  const retire = () => store.retireAddresses(tenant,new Date(now().getTime()-24*3600000));
  const jobs = { deadlines, retire, writes:()=>worker.sweep(), outcomes, poll };
  async function tick() {
    await deadlines();
    await retire();
    await worker.sweep();
    await outcomes();
  }
  return { hooks: { start, turn } satisfies EvalService, poll, tick, worker, outcomes, jobs };
}
