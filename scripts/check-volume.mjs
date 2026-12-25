import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { simulation } from '../server/src/synthetic/database.mjs';
import { syntheticTms } from '../server/src/synthetic/tms.ts';
import { createRescue } from '../server/src/rescue.ts';
import { createDesk } from '../server/src/http/desk.ts';
import { inProcess } from '../tests/http.mjs';

// Generated load only. No pilot files, delivery provider, key or network calls.
const count=2000, tenant=randomUUID(), key=randomUUID(), token=randomUUID();
const pool=simulation();
const rows=Array.from({length:count},(_,i)=>({
  awb:'LOAD-'+(10000+i),incident_id:'NDR-'+i,language:['en','ta','hinglish','hi'][i%4],
  reason:i%2?'ADDRESS_ISSUE':'COD_NOT_READY',created_at:new Date(Date.now()-60000).toISOString(),city:'Test City'
}));
const fake=syntheticTms(key,rows);
let reads=0, writes=0;
let clock=new Date();
const service=createRescue({pool,tenant,key,now:()=>clock,dispatcher:{dispatch:(_,work)=>work()},
  transport:async (url,opts)=>{
    if (opts.method!=='GET') { writes++; throw new Error('Unexpected write'); }
    reads++;
    return fake.transport(url,opts);
  }});
try {
  const first=await service.poll();
  const second=await service.poll();
  assert.deepEqual(first,{created:count,existing:0,skipped:0});
  assert.deepEqual(second,{created:0,existing:count,skipped:0});
  assert.equal(reads,80);
  const desk=inProcess(createDesk(pool,tenant,token),token);
  const unique=new Set();
  let pages=0;
  for (;;) {
    const response=await desk('/api/desk?page='+pages++);
    assert.equal(response.status,200);
    const {items,metrics,more,pilot}=await response.json();
    assert.equal(metrics.total,count);
    assert.equal(pilot.contacts,count);
    for (const item of items) {
      assert.equal(unique.has(item.id),false);
      unique.add(item.id);
    }
    if (!more) break;
  }
  assert.equal(unique.size,count);
  const inbox=await pool.query('SELECT count(*) AS n FROM synthetic_inbox');
  assert.equal(inbox.rows[0].n,count);
  // Advance the simulated clock beyond each idle deadline and race two workers.
  clock=new Date(Date.now()+16*60000);
  const race=await Promise.all([service.jobs.deadlines(),service.jobs.deadlines()]);
  assert.equal(race[0]+race[1],count);
  assert.equal(await service.jobs.deadlines(),0);
  clock=new Date(clock.getTime()+16*60000);
  assert.equal(await service.jobs.deadlines(),count);
  const counts=await pool.query('SELECT template,count(*) AS n FROM synthetic_inbox GROUP BY template');
  const deliveries=Object.fromEntries(counts.rows.map(r=>[r.template,r.n]));
  assert.deepEqual(deliveries,{opening:count,reminder:count,handoff:count});
  const complete=await pool.query(`SELECT conversation_id FROM synthetic_inbox
    GROUP BY conversation_id HAVING count(*)=3 AND count(DISTINCT template)=3`);
  assert.deepEqual(new Set(complete.rows.map(row=>row.conversation_id)),unique);
  assert.equal(writes,0);
  const final=await (await desk('/api/desk')).json();
  assert.equal(final.metrics.waiting,count);
  assert.equal(final.metrics.resolved,0);
  assert.equal(reads,80);
  console.log(JSON.stringify({simulation:true,cases:unique.size,reads,writes,deskPages:pages,deliveries,duplicateOpenings:second.created}));
} finally { await pool.end(); }
