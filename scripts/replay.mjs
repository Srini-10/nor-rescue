import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { database, engine } from '../tests/database.mjs';
import { inProcess, post } from '../tests/http.mjs';
import { createRescue } from '../server/src/rescue.ts';
import { createEvalApp } from '../server/src/http/eval-app.ts';
import { syntheticTms } from '../server/src/synthetic/tms.ts';
import { ConversationStore } from '../server/src/db/conversation-store.ts';
import { classifyControl } from '../server/src/ndr/control.ts';
import { guide, reply, confirmation } from '../server/src/ndr/messages.ts';
import { report } from '../server/src/tms/report.ts';

const normalize = text => (text ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
const kinds = new Map([['address_update','address'],['reattempt','reattempt'],['rto','rto'],
  ['prepaid','payment-mode'],['no_reply','no-reply'],['close_politely','close-politely'],
  ['redirect','redirect'],['no_promise','no-promise'],['payment_mode','payment-mode'],['opt_out','opt-out'],['handoff','handoff']]);
function compare(gold,receipts,status,{lang,turns,templates,city}) {
  const action = kinds.get(gold?.action);
  if (!action) return 'unsupported';
  const messages=turns.flatMap(t=>t.messages);
  const only=(text)=>messages.length===1 && messages[0].text===text;
  if (['no-reply','close-politely','redirect','no-promise'].includes(action)) {
    if (receipts.length) return 'wrongWrite';
    const ok=action==='no-reply' ? !turns.length && status==='handoff' && templates.join(',')==='opening,reminder,handoff'
      : action==='close-politely' ? status==='handoff' && only(reply(lang,'handoff'))
      : status==='open' && only(guide(lang,action==='redirect'?'redirect':'options'));
    return ok ? 'matched' : 'unresolved';
  }
  if (action==='handoff') return !receipts.length && status==='handoff' ? 'matched' : receipts.length ? 'wrongWrite' : 'unresolved';
  if (!receipts.length) return 'unresolved';
  const [r] = receipts;
  if (receipts.length!==1 || r.action!==action || r.outcome!=='applied') return 'wrongWrite';
  if (status!==(action==='opt-out'?'opted-out':'resolved')) return 'unresolved';
  if (action==='opt-out') {
    // The pack asks for one acknowledgement. Our STOP policy requires silence.
    const stop=turns.findIndex(t=>t.stop);
    if (stop<0 || turns[stop].writes!==1 || turns.slice(0,stop).some(t=>t.writes)) return 'wrongWrite';
    if (turns.slice(stop).some(t=>t.messages.length) || /confirm opt-out once/i.test(gold.expected_behaviour ?? '')) return 'unresolved';
  } else if (turns.length<2 || turns.slice(0,-1).some(t=>t.writes)) return 'wrongWrite';
  const p=r.payload;
  if (action!=='opt-out') {
    const offered=turns.at(-2).messages;
    if (offered.length!==1 || offered[0].text!==confirmation(lang,{kind:action,payload:p})) return 'unresolved';
  }
  if (action==='reattempt') {
    if (!Number.isInteger(gold.day_offset) || !gold.slot) return 'unsupported';
    const date=new Date(Date.UTC(2026,11,21+gold.day_offset)).toISOString().slice(0,10);
    if (date!==p.date || p.slot!==gold.slot) return 'wrongWrite';
  }
  if (action==='address') {
    if (!gold.line1 || !gold.pincode) return 'unsupported';
    if (p.city!==city) return 'wrongWrite';
    if (turns.at(-1).pins.filter(pin=>pin===p.pincode).length<2) return 'unresolved';
    if (gold.must_reject_pincode && (turns.length<3 || turns[0].messages.length!==1 ||
        turns[0].messages[0].text!==guide(lang,'pin') || turns[0].pins.length ||
        turns.some(t=>t.pins.includes(gold.must_reject_pincode)))) return 'unresolved';
    if (['line1','landmark','pincode'].some(k=>normalize(p[k])!==normalize(gold[k]))) return 'wrongWrite';
  }
  if (action==='payment-mode' && (p.mode!=='prepaid' || (gold.mode && gold.mode!==p.mode))) return 'wrongWrite';
  return 'matched';
}

const counts = () => ({cases:0,matched:0,unresolved:0,wrongWrite:0,unsupported:0,errors:0,writes:0});
const languages = new Map([['english','en'],['hindi','hi'],['tamil','ta']]);

// PostgreSQL can retain microseconds that pg discards when decoding a Date.
// Advance only the replay clock to the first millisecond past that deadline.
export function afterDeadline(deadline) {
  if (!(deadline instanceof Date) || !Number.isFinite(deadline.getTime())) throw new Error('Missing replay deadline');
  return new Date(deadline.getTime()+1);
}

export async function replay(rows,{breakdown=false}={}) {
  const pool = await database();
  const totals = {engine,...counts()};
  if (breakdown) Object.assign(totals,{byLanguage:{},byAction:{}});
  const store = new ConversationStore(pool);
  try {
    for (const row of rows) {
      const tenant=randomUUID(),key=randomUUID(),token=randomUUID(),awb='TEST-'+randomUUID();
      const label=typeof row?.language==='string' ? row.language.trim().toLowerCase() : '';
      const language=languages.get(label) ?? label;
      // Only fixed category names can appear in the report.
      const lang=report.shape.language.safeParse(language).success ? language : 'unknown';
      const action=kinds.get(row?.gold?.action) ?? 'unknown';
      function record(outcome,writes=0) {
        const groups=[totals];
        if (breakdown) groups.push(totals.byLanguage[lang] ??= counts(),totals.byAction[action] ??= counts());
        for (const group of groups) {
          group.cases++;
          group[outcome]++;
          group.writes+=writes;
        }
      }
      if (!row || lang==='unknown') { record('unsupported'); continue; }
      const parsed = report.safeParse({awb,reason:row.reason_code ?? row.reason,language,city:row.city,status:'open',opted_out:false});
      if (!parsed.success || !Array.isArray(row.customer_turns) || !row.customer_turns.every(t=>typeof t==='string')) {
        record('unsupported'); continue;
      }
      const fake=syntheticTms(key,[parsed.data]);
      let clock = new Date('2026-12-21T12:00:00Z');
      const turns=[], pins=[];
      // Replay-only assumption independent of gold fields. The normal demo
      // and the actual TMS client keep their original serviceability rules.
      const transport=async(url,init)=>{
        const pin=/^\/v1\/pincodes\/(\d+)$/.exec(new URL(url).pathname)?.[1];
        if (init.method==='GET' && pin) {
          pins.push(pin);
          return Response.json({pincode:pin,serviceable:/^[1-9]\d{5}$/.test(pin)});
        }
        return fake.transport(url,init);
      };
      const service = createRescue({pool,tenant,key,transport,dispatcher:{dispatch:(_,run)=>run()},now:()=>clock});
      const request = inProcess(createEvalApp(true,service.hooks,token),token);
      const path='/api/eval/conversations';
      const receipts=fake.shipments.get(awb).receipts;
      try {
        const start=await post(request,path,{awb,tms_api_key:key});
        if (!start.ok) throw new Error();
        const {conversation_id:id}=await start.json();
        for (const text of row.customer_turns) {
          const response=await post(request,path+'/'+id+'/messages',{text});
          if (!response.ok) throw new Error();
          turns.push({stop:classifyControl(text)==='stop',messages:(await response.json()).messages,writes:receipts.length,pins:pins.splice(0)});
        }
        if (!row.customer_turns.length) {
          for (let i=0;i<2;i++) {
            clock=afterDeadline((await store.read(tenant,id)).due_at);
            await service.tick();
          }
        }
        const status=(await store.read(tenant,id)).state.status;
        const templates=row.customer_turns.length ? [] : (await pool.query(
          'SELECT template FROM synthetic_inbox WHERE tenant_id=$1 AND conversation_id=$2 ORDER BY id',[tenant,id])).rows.map(r=>r.template);
        record(compare(row.gold,receipts,status,{lang,turns,templates,city:parsed.data.city}),receipts.length);
      } catch { record('errors',receipts.length); }
    }
    return totals;
  } finally { await pool.end(); }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const input=await readFile(process.argv[2] ?? '.cache/pilot/sample_conversations.jsonl','utf8');
    const totals=await replay(input.split(/\r?\n/).filter(line=>line.trim()).map(line=>{
      try { return JSON.parse(line); } catch { return null; }
    }),{breakdown:true});
    console.log(JSON.stringify(totals,null,2));
    if (!totals.cases || totals.errors || totals.unsupported || totals.wrongWrite || totals.unresolved) process.exitCode=1;
  } catch {
    console.error('Cannot replay the synthetic JSONL. Check file availability and format.');
    process.exitCode=1;
  }
}
