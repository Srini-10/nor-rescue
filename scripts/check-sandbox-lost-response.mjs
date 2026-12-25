// Exercise a real synthetic write with a deliberately dropped client response.
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { simulation } from '../server/src/synthetic/database.mjs';
import { createRescue } from '../server/src/rescue.ts';
import { ConversationStore } from '../server/src/db/conversation-store.ts';
import { RateGate } from '../server/src/tms/client.ts';

if (process.argv[2]!=='--create-synthetic-tenant-and-test') {
  console.error('Explicit synthetic tenant and write test flag required.');
  process.exit(1);
}
const base='https://d2fx6o52qv8n2b.cloudfront.net';
const result={stage:'tenant',shipmentPosts:0};
const pool=simulation();
try {
  const response=await fetch(base+'/v1/sandbox/tenants',{method:'POST',redirect:'error',
    headers:{'content-type':'application/json'},body:JSON.stringify({name:'ndr-lost-'+randomUUID()}),
    signal:AbortSignal.timeout(15000)});
  result.tenantStatus=response.status;
  if (!response.ok) throw Error();
  const tenant=await response.json();
  const key=tenant.api_key??tenant.key??tenant.data?.api_key??tenant.data?.key;
  if (typeof key!=='string') throw Error();
  const gate=new RateGate();
  const dispatcher={dispatch:async(k,work)=>{await gate.acquire(k);return work();}};
  const get=async path=>{
    await gate.acquire(key);
    const r=await fetch(base+path,{headers:{authorization:'Bearer '+key},redirect:'error',
      signal:AbortSignal.timeout(15000)});
    if (!r.ok) throw Error();
    return r.json();
  };
  result.stage='feed';
  const feed=await get('/v1/ndr?status=open&page=1&per_page=50');
  const row=feed.data.find(r=>r.reason_code==='COD_NOT_READY' && r.customer?.preferred_language==='en');
  if (!row) throw Error();
  let dropped=false;
  const transport=async(url,init)=>{
    const response=await fetch(url,init);
    if (init?.method==='POST' && new URL(url).pathname.endsWith('/payment-mode')) {
      result.shipmentPosts++;
      if (response.ok && !dropped) {
        dropped=true;
        await response.body?.cancel();
        throw Error('Simulated lost response');
      }
    }
    return response;
  };
  const service=createRescue({pool,tenant:'lost-test',key,transport,dispatcher,contract:'sandbox'});
  result.stage='workflow';
  const started=await service.hooks.start({awb:row.awb,tms_api_key:key});
  await service.hooks.turn(started.conversation_id,'switch to prepaid');
  await service.hooks.turn(started.conversation_id,'yes');
  result.responseDropped=dropped;
  const store=new ConversationStore(pool);
  result.stateBeforeReview=(await store.read('lost-test',started.conversation_id)).state.status;
  result.review=await service.worker.reconcile(started.conversation_id);
  result.stateAfterReview=(await store.read('lost-test',started.conversation_id)).state.status;
  result.stage='complete';
} catch { result.failure='sandbox-workflow-unavailable'; process.exitCode=1; }
finally { await pool.end(); }
await writeFile('.cache/sandbox-lost-response.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
