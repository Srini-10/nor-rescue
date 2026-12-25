// Runs only on a fresh synthetic tenant. No credentials or customer fields are printed.
import { randomUUID } from 'node:crypto';
import { simulation } from '../server/src/synthetic/database.mjs';
import { createRescue } from '../server/src/rescue.ts';
import { ConversationStore } from '../server/src/db/conversation-store.ts';
import { RateGate } from '../server/src/tms/client.ts';
if (process.argv[2]!=='--create-synthetic-tenant-and-test') {
  console.error('Explicit synthetic tenant and workflow test flag required.');
  process.exit(1);
}
const base='https://d2fx6o52qv8n2b.cloudfront.net';
const result={stage:'tenant'};
const pool=simulation();
try {
  const tenant=await fetch(base+'/v1/sandbox/tenants',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({name:'ndr-workflow-'+randomUUID()}),redirect:'error',signal:AbortSignal.timeout(15000)});
  result.tenantStatus=tenant.status;
  if (!tenant.ok) throw Error();
  const raw=await tenant.json();
  const key=raw.api_key??raw.key??raw.data?.api_key??raw.data?.key;
  if (typeof key!=='string') throw Error();
  const gate=new RateGate();
  const dispatcher={dispatch:async(k,work)=>{await gate.acquire(k);return work();}};
  const get=async path=>{
    await gate.acquire(key);
    const response=await fetch(base+path,{headers:{authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error();
    return response.json();
  };
  result.stage='feed';
  const page=await get('/v1/ndr?status=open&page=1&per_page=50');
  const row=page.data.find(r=>r.reason_code==='COD_NOT_READY' && r.customer?.preferred_language==='en');
  if (!row) throw Error();
  const single=await get('/v1/ndr?awb='+encodeURIComponent(row.awb));
  result.ndrStatus=single.data?.[0]?.status;
  result.stage='conversation';
  const service=createRescue({pool,tenant:'synthetic-workflow',key,transport:fetch,dispatcher,contract:'sandbox'});
  const started=await service.hooks.start({awb:row.awb,tms_api_key:key});
  result.opened=started.messages.length===1;
  const proposed=await service.hooks.turn(started.conversation_id,'switch to prepaid');
  result.proposed=proposed.messages.length===1;
  await service.hooks.turn(started.conversation_id,'yes');
  const store=new ConversationStore(pool);
  result.afterConfirmation=(await store.read('synthetic-workflow',started.conversation_id)).state.status;
  const shipment=await get('/v1/shipments/'+encodeURIComponent(row.awb));
  result.paymentMode=shipment.payment_mode;
  const stopped=await service.hooks.turn(started.conversation_id,'STOP');
  result.stopReplies=stopped.messages.length;
  result.afterStop=(await store.read('synthetic-workflow',started.conversation_id)).state.status;
  result.optedOut=(await get('/v1/shipments/'+encodeURIComponent(row.awb))).opted_out;
  result.stage='complete';
} catch { result.failure='workflow-unavailable'; process.exitCode=1; }
finally { await pool.end(); }
await import('node:fs/promises').then(fs=>fs.writeFile('.cache/sandbox-workflow.json',JSON.stringify(result,null,2)+'\n'));
console.log(JSON.stringify(result,null,2));
