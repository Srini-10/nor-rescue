// Local desk for a dedicated synthetic sandbox key. No external messaging.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { simulation } from '../server/src/synthetic/database.mjs';
import { createRescue } from '../server/src/rescue.ts';
import { createDesk } from '../server/src/http/desk.ts';
import { schedule } from '../server/src/scheduler.ts';
import { RateGate } from '../server/src/tms/client.ts';

if (process.argv[2]!=='--synthetic-only') {
  console.error('Explicit --synthetic-only required.');
  process.exit(1);
}
let key=process.env.NDR_SYNTHETIC_KEY;
const token=process.env.NDR_DESK_TOKEN;
const create=process.argv[3]==='--create-synthetic-tenant';
if ((!key && !create) || !token) {
  console.error('Set a desk token and supply a synthetic key or explicitly request a fresh tenant.');
  process.exit(1);
}
const pool=simulation();
let scheduler, server;
try {
  if (create) {
    const response=await fetch('https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({name:'ndr-desk-'+randomUUID()}),redirect:'error',signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error();
    const tenant=await response.json();
    key=tenant.api_key??tenant.key??tenant.data?.api_key??tenant.data?.key;
    if (typeof key!=='string' || !key) throw Error();
  }
  if (!key) throw Error();
  const gate=new RateGate();
  const dispatcher={dispatch:async(k,work)=>{await gate.acquire(k);return work();}};
  const tenant='sandbox-'+randomUUID();
  const service=createRescue({pool,tenant,key,transport:fetch,dispatcher,contract:'sandbox'});
  // Bound this disposable demonstration to eight cases. Full discovery is
  // available through service.poll and may require many rate-limited reads.
  await gate.acquire(key);
  const response=await fetch('https://d2fx6o52qv8n2b.cloudfront.net/v1/ndr?status=open&page=1&per_page=50',{
    headers:{authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw Error();
  const page=await response.json();
  if (!Array.isArray(page.data)) throw Error();
  let opened=0;
  for (const row of page.data) {
    if (opened>=8) break;
    try { await service.hooks.start({awb:row.awb,tms_api_key:key}); opened++; }
    catch { /* Skip unavailable or incompatible cases. */ }
  }
  if (!opened) throw Error();
  const app=createDesk(pool,tenant,token,id=>service.worker.reconcile(id));
  server=app.listen(4318,'127.0.0.1');
  await once(server,'listening');
  console.log('Synthetic sandbox desk: http://127.0.0.1:4318 · '+opened+' cases');
  const {poll,...jobs}=service.jobs;
  scheduler=schedule(jobs,name=>console.error('Sandbox job failed',name));
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>server.close());
  await once(server,'close');
} catch {
  console.error('Sandbox desk unavailable. Check the local configuration and sandbox availability.');
  process.exitCode=1;
} finally {
  await scheduler?.stop();
  await pool.end();
}
