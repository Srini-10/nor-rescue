import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRescue } from '../server/src/rescue.ts';
import { createEvalApp } from '../server/src/http/eval-app.ts';
import { createDesk } from '../server/src/http/desk.ts';
import { syntheticTms } from '../server/src/synthetic/tms.ts';
import { ConversationStore } from '../server/src/db/conversation-store.ts';
import { database, engine } from './database.mjs';
import { inProcess, post } from './http.mjs';

const path = '/api/eval/conversations';
const address = 'It is 12 Synthetic Private Lane, near Park, pincode 560001';
const noopGate = {dispatch:(_key,work) => work()};
async function setup(t, reason = 'CUSTOMER_NOT_REACHABLE', options = {}) {
  const pool = await database();
  t.after(() => pool.end());
  const tenant = randomUUID(), key = randomUUID(), token = randomUUID(), awb = 'DEMO-'+randomUUID();
  const fake = syntheticTms(key,[{awb,reason,incident_id:options.incident,language:options.language ?? 'en',city:'Test City'}]);
  const shipment = fake.shipments.get(awb);
  const calls = [];
  const config = {pool,tenant,key,dispatcher:options.gate ?? noopGate,
    now:() => new Date('2026-12-24T11:00:00Z'),
    transport:async (url,init) => {
      calls.push({url,method:init.method,key:init.headers['Idempotency-Key']});
      return options.intercept ? options.intercept(url,init,() => fake.transport(url,init),shipment) : fake.transport(url,init);
    },
  };
  const service = createRescue(config);
  const app = createEvalApp(true,service.hooks,token);
  const request = inProcess(app,token);
  const start = () => post(request,path,{awb,tms_api_key:key});
  const opening = await start();
  assert.equal(opening.status,200);
  const {conversation_id:id,messages} = await opening.json();
  const turn = async text => {
    const result = await post(request,path+'/'+id+'/messages',{text});
    assert.equal(result.status,200);
    return (await result.json()).messages.map(m => m.text);
  };
  const store = new ConversationStore(pool);
  const state = async () => (await store.read(tenant,id)).state.status;
  const writes = () => calls.filter(c => c.method === 'POST');
  return {pool,tenant,key,token,awb,shipment,calls,config,service,app,request,start,id,messages,turn,store,state,writes};
}

for (const [reason,text,action,payload] of [
  ['CUSTOMER_NOT_REACHABLE','tomorrow morning','reattempt',{date:'2026-12-25',slot:'morning',note:''}],
  ['ADDRESS_ISSUE',address,'address',{line1:'12 Synthetic Private Lane',landmark:'Park',city:'Test City',pincode:'560001'}],
  ['COD_NOT_READY','switch to prepaid','payment-mode',{mode:'prepaid'}],
  ['CUSTOMER_REFUSED','return to sender','rto',{reason:'customer requested return'}],
]) {
  test(`${engine}: authenticated HTTP through verified ${action} readback`, async t => {
    const f = await setup(t,reason);
    assert.equal(f.messages.length,1);
    assert.match((await f.turn(text))[0],/confirm/i);
    assert.equal(f.writes().length,0);
    assert.match((await f.turn('yes'))[0],/has confirmed/);
    assert.equal(await f.state(),'resolved');
    assert.deepEqual(f.shipment.receipts,[{action,payload,outcome:'applied',idempotency_key:f.writes()[0].key}]);
    assert.equal(f.shipment.status,action);
    assert.deepEqual(await f.turn('yes'),[]);
    assert.equal(f.writes().length,1);
    if (action==='address') assert.equal(f.calls.filter(c => c.url.includes('/pincodes/')).length,2);
  });
}

test(engine+': lost POST response reconciles by reading, with no duplicate POST',async t => {
  const f = await setup(t,undefined,{intercept:async (_url,init,send) => {
    const response = await send();
    if (init.method === 'POST') throw new Error('lost');
    return response;
  }});
  await f.turn('tomorrow afternoon');
  assert.match((await f.turn('yes'))[0],/has confirmed/);
  assert.equal(f.writes().length,1);
  assert.equal(f.shipment.receipts.length,1);
  assert.equal(await f.state(),'resolved');
});

test(engine+': a 2xx with missing or conflicting proof remains uncertain across restart until exact evidence',async t => {
  let mode = 'missing';
  const f = await setup(t,undefined,{intercept:async (url,init,send,shipment) => {
    if (init.method !== 'GET' || !url.includes('/shipments/') || mode === 'exact') return send();
    const r = shipment.receipts[0];
    const receipts = {missing:[],duplicate:[r,r],key:[{...r,idempotency_key:randomUUID()}],
      action:[{...r,action:'rto'}],payload:[{...r,payload:{}}],awb:[r]}[mode];
    return Response.json({awb:mode==='awb'?'other':shipment.awb,receipts});
  }});
  await f.turn('tomorrow morning');
  assert.match((await f.turn('yes'))[0],/awaiting review/);
  const resumed = createRescue(f.config);
  for (mode of ['duplicate','key','action','payload','awb']) {
    await resumed.worker.sweep();
    assert.equal(await f.state(),'authorized');
  }
  mode = 'exact';
  await resumed.worker.sweep();
  assert.equal(await f.state(),'resolved');
  assert.equal(f.writes().length,1);
});

test(engine+': confirmed rejection hands off instead of reporting success',async t => {
  const f = await setup(t,undefined,{intercept:async (_url,init,send,shipment) => {
    if (init.method === 'POST') shipment.opted_out = true;
    return send();
  }});
  await f.turn('tomorrow morning');
  assert.match((await f.turn('yes'))[0],/operator/);
  assert.equal(await f.state(),'handoff');
  assert.equal(f.shipment.receipts[0].outcome,'rejected');
});

test(engine+': STOP before gated claim cancels a pending write and suppresses messages',async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const f = await setup(t,undefined,{gate:{async dispatch(_key,work) {
    if (++calls === 3) { entered.resolve(); await release.promise; }
    return work();
  }}});
  await f.turn('tomorrow morning');
  const pending = f.turn('yes');
  await entered.promise;
  try { assert.deepEqual(await f.turn('STOP'),[]); } finally { release.resolve(); }
  assert.deepEqual(await pending,[]);
  assert.deepEqual(await f.turn('STOP'),[]);
  assert.deepEqual(await f.turn('tomorrow morning'),[]);
  assert.equal(f.shipment.opted_out,true);
  assert.equal(f.writes().length,1);
  assert.equal(await f.state(),'opted-out');
});

test(engine+': STOP after transmission wins over late readback',async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const f = await setup(t,undefined,{intercept:async (url,init,send) => {
    const result = await send();
    if (url.endsWith('/reattempt')) { entered.resolve(); await release.promise; }
    return result;
  }});
  await f.turn('tomorrow morning');
  const pending = f.turn('yes');
  await entered.promise;
  try { assert.deepEqual(await f.turn('STOP'),[]); } finally { release.resolve(); }
  assert.deepEqual(await pending,[]);
  assert.deepEqual(f.shipment.receipts.map(r => r.action),['reattempt','opt-out']);
  assert.equal(await f.state(),'opted-out');
});

test(engine+': serviceability revoked between confirmation and write blocks address submission',async t => {
  let checks = 0;
  const f = await setup(t,'ADDRESS_ISSUE',{intercept:async (url,_init,send) =>
    url.includes('/pincodes/') && ++checks===2 ? Response.json({pincode:'560001',serviceable:false}) : send()});
  await f.turn(address);
  assert.match((await f.turn('yes'))[0],/operator/);
  assert.equal(await f.state(),'handoff');
  assert.equal(f.writes().length,0);
});

test(engine+': unclear correction invalidates a pending offer, and no means no write',async t => {
  const f = await setup(t);
  await f.turn('tomorrow morning');
  await f.turn('no');
  assert.equal(await f.state(),'open');
  await f.turn('tomorrow evening');
  await f.turn('actually change that');
  await f.turn('yes');
  assert.equal(await f.state(),'handoff');
  assert.equal(f.writes().length,0);
});

test(engine+': stale yes cannot authorize a correction while serviceability is checked',async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const f = await setup(t,'ADDRESS_ISSUE',{intercept:async (url,_init,send) => {
    if (url.includes('/pincodes/')) { entered.resolve(); await release.promise; }
    return send();
  }});
  await f.turn(address);
  const pending = f.turn('yes');
  await entered.promise;
  try { await f.turn(address.replace('12','33')); } finally { release.resolve(); }
  assert.deepEqual(await pending,[]);
  assert.equal(await f.state(),'confirming');
  assert.equal(f.writes().length,0);
});

test(engine+': private evaluator requires a separate token, rejects the wrong TMS key and isolates tenants',async t => {
  const f = await setup(t);
  assert.equal((await post(inProcess(f.app),path,{})).status,401);
  assert.equal((await post(inProcess(createEvalApp(true,f.service.hooks)),path,{})).status,404);
  assert.equal((await post(f.request,path,{awb:f.awb,tms_api_key:randomUUID()})).status,503);
  assert.equal(f.calls.length,1);
  const other = createRescue({...f.config,tenant:randomUUID()});
  await assert.rejects(other.hooks.turn(f.id,'STOP'));
  assert.equal(f.writes().length,0);
  assert.equal((await f.start()).status,503);
});

test(engine+': desk exposes only scoped summaries, no eval routes, and takeover stops automation except STOP',async t => {
  const f = await setup(t,'ADDRESS_ISSUE');
  await f.turn(address);
  const token = randomUUID();
  const app = createDesk(f.pool,f.tenant,token);
  const desk = inProcess(app,token);
  const other = inProcess(createDesk(f.pool,randomUUID(),token),token);
  const url = '/api/desk/'+f.id;
  assert.equal((await inProcess(app)(url)).status,401);
  assert.equal((await inProcess(app,f.token)(url)).status,401);
  assert.equal((await post(desk,path,{})).status,404);
  assert.equal((await other(url)).status,404);
  assert.equal((await post(other,url+'/takeover',{})).status,404);
  assert.equal((await desk('/api/desk?tenant=other')).status,400);
  const list = await (await desk('/api/desk?status=confirming&reason=ADDRESS_ISSUE')).json();
  assert.equal(list.items.length,1);
  assert.equal(list.metrics.total,1);
  const activity = await (await desk(url)).json();
  assert.deepEqual(activity.activity.map(r => r.kind),['opening','propose','confirm']);
  for (const sensitive of ['Private Lane','560001','Test City',f.awb,f.key,token]) {
    assert.equal(JSON.stringify([list,activity]).includes(sensitive),false);
  }
  assert.equal((await post(desk,url+'/takeover',{})).status,204);
  assert.equal((await post(desk,url+'/takeover',{})).status,409);
  assert.deepEqual(await f.turn('yes'),[]);
  assert.equal(await f.state(),'handoff');
  assert.equal(f.writes().length,0);
  assert.deepEqual(await f.turn('STOP'),[]);
  assert.equal(f.shipment.opted_out,true);
});

test(engine+': only one reminder across sweeps, then handoff',async t => {
  const f = await setup(t);
  const forceDue = () => f.pool.query('UPDATE conversations SET due_at=$1 WHERE tenant_id=$2 AND id=$3',
    [new Date('2026-12-23T00:00:00Z'),f.tenant,f.id]);
  await forceDue();
  await f.service.tick();
  await f.service.tick();
  assert.equal(await f.state(),'open');
  await forceDue();
  await f.service.tick();
  assert.equal(await f.state(),'handoff');
  assert.deepEqual((await f.store.timeline(f.tenant,f.id)).map(x => x.effect_type),['handoff','reminder']);
});

test(engine+': upstream closure while waiting for confirmation prevents a later write',async t => {
  const f = await setup(t);
  await f.turn('tomorrow morning');
  f.shipment.status = 'closed';
  await f.turn('yes');
  assert.equal(f.writes().length,0);
  assert.equal(await f.state(),'handoff');
});

test(engine+': simultaneous confirmations claim a single action',async t => {
  const f = await setup(t);
  await f.turn('tomorrow evening');
  await Promise.all([f.turn('yes'),f.turn('yes'),f.turn('yes')]);
  assert.equal(await f.state(),'resolved');
  assert.equal(f.writes().length,1);
});

test(engine+': expired lease goes through readback only, never an automatic replay',async t => {
  const f = await setup(t);
  await f.turn('tomorrow evening');
  const {state} = await f.store.read(f.tenant,f.id);
  const result = await f.store.accept(f.tenant,f.id,state,{type:'confirm',yes:true,revision:state.revision},f.config.now());
  const claim = await f.store.claimPending(f.tenant,f.id,result.write.id);
  await f.pool.query('UPDATE confirmed_write_operations SET lease_until=$1 WHERE tenant_id=$2 AND id=$3',
    [new Date('2000-01-01T00:00:00Z'),f.tenant,claim.id]);
  await f.service.worker.sweep();
  assert.equal(await f.state(),'authorized');
  assert.equal(f.writes().length,0);
  f.shipment.receipts.push({action:claim.action,idempotency_key:claim.idempotency_key,payload:claim.payload,outcome:'applied'});
  await f.service.worker.sweep();
  assert.equal(await f.state(),'resolved');
  assert.equal(f.writes().length,0);
});

test(engine+': Hindi, Tamil and Hinglish proposals require explicit confirmation',async t => {
  for (const [language,text,yes] of [['hi','कल सुबह','हाँ'],['ta','நாளை காலை','சரி'],['hinglish','kal subah','haan']]) {
    const f = await setup(t,undefined,{language});
    assert.match((await f.turn(text))[0],/2026-12-25/);
    assert.equal(f.writes().length,0);
    await f.turn(yes);
    assert.equal(await f.state(),'resolved');
  }
});

test(engine+': desk serves the local login and assets with security headers, never an evaluator',async t => {
  const f = await setup(t);
  const desk = inProcess(createDesk(f.pool,f.tenant,randomUUID()));
  const page = await desk('/');
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(await page.text(),/Sign in to the queue/);
  assert.match(await (await desk('/desk.js')).text(),/\/api\/desk/);
  assert.match(await (await desk('/desk.css')).text(),/\.panes/);
  assert.equal((await desk('/api/eval/conversations')).status,404);
});

test(engine+': long STOP and unserviceable address fail safely without a normal write',async t => {
  const f = await setup(t,'ADDRESS_ISSUE');
  await f.turn(address.replace('560001','560002'));
  assert.match((await f.turn('yes'))[0],/validate/);
  assert.equal(await f.state(),'open');
  assert.equal(f.writes().length,0);
  assert.deepEqual(await f.turn('STOP,'+'a'.repeat(300)),[]);
  assert.equal(f.shipment.opted_out,true);
  assert.equal(f.writes().length,1);
});

test(engine+': an unverified opt-out stays silent and visible, even after subsequent turns',async t => {
  const f = await setup(t,undefined,{intercept:async (url,init,send) => {
    if (init.method==='POST') throw new Error('connection dropped');
    return send();
  }});
  assert.deepEqual(await f.turn('STOP'),[]);
  assert.deepEqual(await f.turn('yes'),[]);
  assert.equal(await f.state(),'opted-out');
  assert.equal(f.shipment.opted_out,false);
  await f.service.worker.sweep();
  assert.equal(f.writes().length,1);
  const token = randomUUID();
  const desk = inProcess(createDesk(f.pool,f.tenant,token),token);
  const {metrics,items} = await (await desk('/api/desk')).json();
  assert.equal(metrics.uncertain,1);
  assert.equal(items[0].write_state,'uncertain');
});

test(engine+': opt-out or AWB mismatch in the upstream report prevents a new opening',async t => {
  const f = await setup(t);
  const next = createRescue({...f.config,tenant:randomUUID()});
  f.shipment.opted_out = true;
  await assert.rejects(next.hooks.start({awb:f.awb,tms_api_key:f.key}));
  f.shipment.opted_out = false;
  f.shipment.awb = 'different';
  await assert.rejects(next.hooks.start({awb:f.awb,tms_api_key:f.key}));
});

test(engine+': repeated paginated discovery deduplicates cases and ignores opted-out shipments',async t => {
  const f = await setup(t);
  const fixtures = Array.from({length:54},(_,i)=>({awb:'POLL-'+i,reason:'ADDRESS_ISSUE',language:'en',city:'Test City',opted_out:i===53}));
  const fake = syntheticTms(f.key,fixtures);
  const tenant = randomUUID();
  const service = createRescue({...f.config,tenant,transport:fake.transport});
  const runs = await Promise.all([service.poll(),service.poll()]);
  assert.equal(runs[0].created+runs[1].created,53);
  assert.deepEqual(await service.poll(),{created:0,existing:53,skipped:0});
  const result = await f.pool.query("SELECT count(*)::int AS n FROM rescue_activity WHERE tenant_id=$1 AND kind='opening'",[tenant]);
  assert.equal(result.rows[0].n,53);
});

test('sandbox probe uses documented reads only and discloses no response values',async () => {
  const {checkSandbox} = await import('../scripts/check-sandbox.mjs');
  const {TmsClient} = await import('../server/src/tms/client.ts');
  const methods = [];
  const client = new TmsClient(randomUUID(),{fetch:async (url,init) => {
    methods.push([init.method,new URL(url).pathname]);
    return Response.json({awb:'TEST',timeline:[{text:'sensitive'}],data:[{reason_code:'test'}],pincode:'560001',serviceable:false});
  }});
  assert.deepEqual(await checkSandbox(client,'TEST','560001'),{
    ndrCompatible:false,incidentMatches:false,receiptShape:"incompatible",shipmentMatches:true,timelineArray:true,receiptsArray:false,pincodeCompatible:true,
  });
  assert.deepEqual(methods,[['GET','/v1/ndr'],['GET','/v1/shipments/TEST'],['GET','/v1/pincodes/560001']]);
});

test(engine+': replay checks receipts, never supplies missing yes and counts unsupported rows',async () => {
  const {replay}=await import('../scripts/replay.mjs');
  const row={reason_code:'CUSTOMER_NOT_REACHABLE',city:'Test City',language:'English',
    customer_turns:['tomorrow morning','yes'],gold:{action:'reattempt',day_offset:1,slot:'morning'}};
  assert.deepEqual(await replay([row,{...row,customer_turns:['tomorrow morning']},
    {...row,gold:{action:'rto'}},{...row,customer_turns:[],gold:{action:'handoff'}},{}]),
    {engine,cases:5,matched:2,wrongWrite:1,unresolved:1,unsupported:1,writes:2,errors:0});
});

test(engine+': drafts require takeover, only one concurrent takeover wins and STOP blocks drafts', async t => {
  const f = await setup(t);
  const token = randomUUID();
  const desk = inProcess(createDesk(f.pool,f.tenant,token),token);
  const url='/api/desk/'+f.id;
  assert.equal((await post(desk,url+'/draft/review',{})).status,409);
  const attempts=await Promise.all([post(desk,url+'/takeover',{}),post(desk,url+'/takeover',{})]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[204,409]);
  assert.equal((await post(desk,url+'/draft/arbitrary',{})).status,404);
  assert.equal((await post(desk,url+'/draft/review',{})).status,200);
  await f.turn('STOP');
  assert.equal((await post(desk,url+'/draft/review',{})).status,409);
  assert.deepEqual(f.shipment.receipts.map(r=>r.action),['opt-out']);
});

test(engine+': repeat incident needs a newer unique identity, STOP on the old chat suppresses the new case',async t=>{
  const pool=await database();
  t.after(()=>pool.end());
  const tenant=randomUUID(),key=randomUUID(),awb=randomUUID();
  const fake=syntheticTms(key,[{awb,language:'en',reason:'COD_NOT_READY',city:'City',incident_id:'first',created_at:'2026-12-21T01:00:00Z'}]);
  const service=createRescue({pool,tenant,key,transport:fake.transport,dispatcher:noopGate});
  const start=()=>service.hooks.start({awb,tms_api_key:key});
  const first=(await start()).conversation_id;
  await service.hooks.turn(first,'switch to prepaid');
  await service.hooks.turn(first,'yes');
  const shipment=fake.shipments.get(awb);
  shipment.status='open';
  shipment.incident_id='next';
  await assert.rejects(start());
  shipment.created_at='2026-12-22T01:00:00Z';
  const second=(await start()).conversation_id;
  assert.notEqual(first,second);
  await service.hooks.turn(second,'switch to prepaid');
  await service.hooks.turn(first,'STOP');
  assert.equal((await new ConversationStore(pool).read(tenant,second)).state.status,'opted-out');
  assert.deepEqual((await service.hooks.turn(second,'yes')).messages,[]);
  assert.deepEqual(shipment.receipts.map(r=>r.action),['payment-mode','opt-out']);
  shipment.opted_out=false;
  shipment.incident_id='third';
  shipment.created_at='2026-12-23T01:00:00Z';
  await assert.rejects(start());
});

test(engine+': encrypted address persists across workers with the same key, STOP works without it',async t=>{
  const f=await setup(t,'ADDRESS_ISSUE');
  const config={...f.config,addressKey:Buffer.from(randomUUID().replaceAll('-',''))};
  const first=createRescue(config);
  await first.hooks.turn(f.id,address);
  const raw=await f.store.read(f.tenant,f.id);
  assert.ok(raw.state.proposal.payload.encrypted);
  assert.doesNotMatch(JSON.stringify(raw),/Private Lane|560001/);
  await assert.rejects(f.service.hooks.turn(f.id,'yes'),/Address unavailable/);
  await createRescue(config).hooks.turn(f.id,'yes');
  assert.equal(f.shipment.receipts[0].payload.line1,'12 Synthetic Private Lane');
  const ops=await f.pool.query('SELECT payload FROM confirmed_write_operations WHERE tenant_id=$1',[f.tenant]);
  assert.ok(ops.rows[0].payload.encrypted);
  assert.doesNotMatch(JSON.stringify(ops.rows),/Private Lane|560001/);
  const second=await setup(t,'ADDRESS_ISSUE');
  await second.turn(address);
  await createRescue(second.config).hooks.turn(second.id,'STOP');
  assert.equal(second.shipment.opted_out,true);
});

test(engine+': viewers cannot take over, nonowners cannot draft, actor is audited',async t=>{
  const f=await setup(t);
  const accounts=['viewer','operator','operator'].map((role,i)=>({role,id:'account-'+i,token:randomUUID()}));
  const app=createDesk(f.pool,f.tenant,accounts);
  const [viewer,owner,peer]=accounts.map(p=>inProcess(app,p.token));
  const url='/api/desk/'+f.id;
  assert.equal((await viewer(url)).status,200);
  assert.equal((await post(viewer,url+'/takeover',{})).status,403);
  assert.equal((await post(owner,url+'/takeover',{})).status,204);
  assert.equal((await post(peer,url+'/draft/clarify',{})).status,409);
  assert.equal((await post(owner,url+'/draft/clarify',{})).status,200);
  const audit=await f.pool.query("SELECT actor_id FROM rescue_activity WHERE tenant_id=$1 AND source='operator'",[f.tenant]);
  assert.deepEqual(audit.rows.map(r=>r.actor_id),['account-1','account-1']);
});

test(engine+': date then slot, corrected slot and new explicit confirmation',async t=>{
  const f=await setup(t);
  assert.match((await f.turn('tomorrow'))[0],/morning, afternoon or evening/);
  assert.match((await f.turn('morning'))[0],/2026-12-25, morning/);
  assert.match((await f.turn('evening'))[0],/2026-12-25, evening/);
  assert.equal(f.writes().length,0);
  await f.turn('yes please');
  assert.equal(f.shipment.receipts[0].payload.slot,'evening');
});
test(engine+': a partial correction clears the previous offer even if the next reply is yes',async t=>{
  const f=await setup(t);
  await f.turn('tomorrow morning');
  await f.turn('day after tomorrow');
  await f.turn('yes');
  assert.equal(f.writes().length,0);
  await f.turn('opt-out');
  assert.equal(f.shipment.opted_out,true);
});
test(engine+': inbox only delivers a preview once, respects STOP, and ignores unrelated tenants',async t=>{
  const f=await setup(t);
  await f.store.takeover(f.tenant,f.id);
  const send = () => f.store.deliverTemplate(f.tenant,f.id,'review','local');
  assert.equal(await send(),false);
  await f.store.prepareReply(f.tenant,f.id,'review');
  assert.equal(await send(),true);
  assert.equal(await send(),false);
  assert.deepEqual(await f.store.inbox('unrelated',f.id),[]);
  await f.store.prepareReply(f.tenant,f.id,'clarify');
  await f.turn('STOP');
  assert.equal(await f.store.deliverTemplate(f.tenant,f.id,'clarify','local'),false);
  assert.equal((await f.store.inbox(f.tenant,f.id)).length,2);
});

test(engine+': outcome import checks tenant, shipment and incident and cannot change a terminal result',async t=>{
  const {pilotReport, recordOutcome}=await import('../server/src/metrics.ts');
  const pool=await database();
  t.after(()=>pool.end());
  const tenant=randomUUID(),key=randomUUID(),awb=randomUUID();
  const fixture={awb,language:'en',reason:'COD_NOT_READY',city:'City',incident_id:'unique',created_at:new Date(Date.now()-60000).toISOString()};
  const fake=syntheticTms(key,[fixture]);
  const service=createRescue({pool,tenant,key,transport:fake.transport,dispatcher:noopGate});
  const {conversation_id:id}=await service.hooks.start({awb,tms_api_key:key});
  await service.hooks.turn(id,'switch to prepaid');
  await service.hooks.turn(id,'yes');
  assert.equal((await pilotReport(pool,tenant)).delivered,0);
  const shipment=fake.shipments.get(awb);
  Object.assign(shipment,{incident_id:'different',delivery_outcome:'delivered',cost_paise:750});
  assert.equal(await service.outcomes(),0);
  shipment.incident_id='unique';
  assert.equal(await service.outcomes(),1);
  assert.equal(await recordOutcome(pool,'other',shipment),false);
  assert.equal(await recordOutcome(pool,tenant,{...shipment,delivery_outcome:'returned'}),false);
  const pilot=await pilotReport(pool,tenant);
  assert.equal(pilot.delivered,1);
  assert.equal(pilot.rupeesPerRescue,7.5);
  assert.equal(pilot.successful,0);
});

test(engine+': retention removes only terminal address payloads, preserving uncertain evidence',async t=>{
  const f=await setup(t,'ADDRESS_ISSUE',{intercept:async (url,init,send)=>
    init.method==='GET' && url.includes('/shipments/') ? Response.json({}) : send()});
  await f.turn(address);
  await f.turn('yes');
  const future=new Date(Date.now()+3600000);
  assert.equal(await f.store.retireAddresses(f.tenant,future),0);
  const settled=await setup(t,'ADDRESS_ISSUE');
  await settled.turn(address);
  await settled.turn('yes');
  assert.equal(await settled.store.retireAddresses(settled.tenant,future),1);
  const {rows:[op]}=await settled.pool.query('SELECT state,payload FROM confirmed_write_operations WHERE tenant_id=$1',[settled.tenant]);
  assert.deepEqual(op.payload,{});
  assert.equal(op.state,'succeeded');
});

test(engine+': manual desk verification filters by suffix and never resends an uncertain write',async t=>{
  let visible=false;
  const f=await setup(t,undefined,{intercept:async (url,init,send)=>
    !visible && init.method==='GET' && url.includes('/shipments/') ? Response.json({}) : send()});
  await f.turn('tomorrow morning');
  await f.turn('yes');
  const token=randomUUID();
  const desk=inProcess(createDesk(f.pool,f.tenant,token,id=>f.service.worker.reconcile(id)),token);
  const filter='/api/desk?uncertain=true&suffix='+f.awb.slice(-4);
  assert.equal((await (await desk(filter)).json()).items.length,1);
  assert.equal((await desk('/api/desk?suffix=123456')).status,400);
  const url='/api/desk/'+f.id+'/reconcile';
  assert.deepEqual(await (await post(desk,url,{})).json(),{checked:1,settled:0});
  visible=true;
  assert.deepEqual(await (await post(desk,url,{})).json(),{checked:1,settled:1});
  assert.equal((await (await desk(filter)).json()).items.length,0);
  assert.equal(f.writes().length,1);
  assert.equal(await f.state(),'resolved');
});

test(engine+': stale confirmation retains ciphertext and customer replies after takeover are classified only',async t=>{
  const {AddressVault}=await import('../server/src/db/privacy.ts');
  const f=await setup(t,'ADDRESS_ISSUE');
  const config={...f.config,addressKey:Buffer.from(randomUUID().replaceAll('-',''))};
  const service=createRescue(config);
  const secured=new ConversationStore(f.pool,new AddressVault(config.addressKey));
  await service.hooks.turn(f.id,address);
  const before=(await f.store.read(f.tenant,f.id)).state;
  await secured.apply(f.tenant,f.id,{type:'confirm',revision:0,yes:true},f.config.now(),'560001');
  assert.deepEqual((await f.store.read(f.tenant,f.id)).state,before);
  await secured.takeover(f.tenant,f.id);
  assert.deepEqual((await service.hooks.turn(f.id,'Private customer note')).messages,[]);
  const {rows}=await f.pool.query('SELECT * FROM rescue_activity WHERE tenant_id=$1 ORDER BY id',[f.tenant]);
  assert.equal(rows.at(-1).source,'customer');
  assert.doesNotMatch(JSON.stringify(rows),/Private customer note|Private Lane/);
});

test(engine+': an incident replacement during confirmation blocks the queued action',async t=>{
  const f=await setup(t);
  await f.turn('tomorrow morning');
  f.shipment.incident_id='different-incident';
  await f.turn('yes');
  assert.equal(f.writes().length,0);
  assert.equal(await f.state(),'handoff');
});

test(engine+': recovery prioritizes pending STOP and continues after an unreadable address',async t=>{
  const pool=await database();
  t.after(()=>pool.end());
  const tenant=randomUUID(),key=randomUUID();
  const fixtures=['ADDRESS_ISSUE','COD_NOT_READY','CUSTOMER_NOT_REACHABLE'].map(reason=>({
    awb:randomUUID(),reason,language:'en',city:'Test City',
  }));
  const fake=syntheticTms(key,fixtures);
  const actions=[];
  const config={pool,tenant,key,dispatcher:noopGate,transport:async(url,init)=>{
    if (init.method==='POST') actions.push(url.split('/').at(-1));
    return fake.transport(url,init);
  }};
  const first=createRescue(config);
  const ids=[];
  for (const fixture of fixtures) ids.push((await first.hooks.start({awb:fixture.awb,tms_api_key:key})).conversation_id);
  // Stop at the durable intent boundary to mimic process loss before a claim.
  first.worker.run=async()=>{};
  await first.hooks.turn(ids[0],address);
  await first.hooks.turn(ids[0],'yes');
  await first.hooks.turn(ids[1],'switch to prepaid');
  await first.hooks.turn(ids[1],'yes');
  await first.hooks.turn(ids[2],'STOP');
  assert.deepEqual(actions,[]);
  const next=createRescue(config);
  await assert.rejects(next.worker.sweep(),/require review/);
  assert.deepEqual(actions,['opt-out','payment-mode']);
  const store=new ConversationStore(pool);
  assert.equal((await store.read(tenant,ids[0])).state.status,'authorized');
  assert.equal((await store.read(tenant,ids[1])).state.status,'resolved');
  assert.equal((await store.read(tenant,ids[2])).state.status,'opted-out');
});

test(engine+': two deadline workers with a simultaneous STOP leave no post-STOP reminder',async t=>{
  const f=await setup(t);
  await f.pool.query('UPDATE conversations SET due_at=$1 WHERE tenant_id=$2 AND id=$3',
    [new Date('2026-12-20T00:00:00Z'),f.tenant,f.id]);
  const another=createRescue(f.config);
  await Promise.all([f.service.jobs.deadlines(),another.jobs.deadlines(),f.turn('STOP')]);
  await another.jobs.deadlines();
  const {rows}=await f.pool.query('SELECT kind FROM rescue_activity WHERE tenant_id=$1 AND conversation_id=$2 ORDER BY id',[f.tenant,f.id]);
  const kinds=rows.map(r=>r.kind);
  assert.ok(kinds.includes('stop'));
  assert.ok(kinds.filter(k=>k==='reminder').length<=1);
  assert.ok(kinds.lastIndexOf('reminder')<kinds.indexOf('stop'));
  assert.equal(await f.state(),'opted-out');
});

test(engine+': replay isolates malformed records and reports only fixed categories',async()=>{
  const {replay}=await import('../scripts/replay.mjs');
  const row={reason_code:'CUSTOMER_NOT_REACHABLE',city:'Test City',language:'English',
    customer_turns:['tomorrow morning','yes'],gold:{action:'reattempt',day_offset:1,slot:'morning'}};
  const result=await replay([null,{language:42},{language:'PRIVATE',gold:{action:'PRIVATE'}},
    {...row,gold:{action:'handoff'}},row],{breakdown:true});
  assert.equal(result.cases,5);
  assert.equal(result.byLanguage.unknown.unsupported,3);
  assert.equal(result.byLanguage.en.writes,2);
  assert.equal(result.byAction.handoff.wrongWrite,1);
  assert.equal(result.byAction.reattempt.matched,1);
  assert.equal(result.byAction.unknown.cases,3);
  assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
});

test(engine+': receipt from a different or missing incident cannot settle an action',async t=>{
  const f=await setup(t,'COD_NOT_READY',{incident:'original',intercept:async(_url,init,send,shipment)=>{
    const response=await send();
    if (init.method==='POST') shipment.incident_id='replacement';
    return response;
  }});
  await f.turn('switch to prepaid');
  await f.turn('yes');
  assert.equal(await f.state(),'authorized');
  delete f.shipment.incident_id;
  assert.deepEqual(await f.service.worker.reconcile(f.id),{checked:1,settled:0});
  await f.service.worker.sweep();
  assert.equal(await f.state(),'authorized');
  f.shipment.incident_id='original';
  assert.deepEqual(await f.service.worker.reconcile(f.id),{checked:1,settled:1});
  assert.equal(await f.state(),'resolved');
  assert.equal(f.writes().length,1);
});

test(engine+': shipment-wide opt-out remains verifiable across incident rollover',async t=>{
  const f=await setup(t,'COD_NOT_READY',{incident:'original'});
  f.shipment.incident_id='replacement';
  assert.deepEqual(await f.turn('STOP'),[]);
  assert.equal(await f.state(),'opted-out');
  const {rows}=await f.pool.query('SELECT action,state FROM confirmed_write_operations WHERE tenant_id=$1',[f.tenant]);
  assert.deepEqual(rows,[{action:'opt-out',state:'succeeded'}]);
});

test(engine+': idle replay crosses a sub-millisecond PostgreSQL deadline before each sweep',async t=>{
  const {afterDeadline}=await import('../scripts/replay.mjs');
  const {default:pg}=await import('pg');
  const decode=pg.types.getTypeParser(1184);
  const timestamp='2026-12-21 12:15:00.123999+00';
  const decoded=decode(timestamp);
  assert.equal(decoded.toISOString(),'2026-12-21T12:15:00.123Z');
  assert.equal(afterDeadline(decoded).toISOString(),'2026-12-21T12:15:00.124Z');
  assert.throws(()=>afterDeadline(null));
  const f=await setup(t);
  await f.pool.query('UPDATE conversations SET due_at=$1 WHERE tenant_id=$2 AND id=$3',
    [engine==='PostgreSQL' ? timestamp : decoded,f.tenant,f.id]);
  let clock=new Date(decoded);
  const service=createRescue({...f.config,now:()=>clock});
  if (engine==='PostgreSQL') assert.equal(await service.jobs.deadlines(),0);
  for (const template of ['reminder','handoff']) {
    clock=afterDeadline((await f.store.read(f.tenant,f.id)).due_at);
    await service.tick();
    const {rows}=await f.pool.query('SELECT template FROM synthetic_inbox WHERE tenant_id=$1 AND conversation_id=$2 ORDER BY id',[f.tenant,f.id]);
    assert.deepEqual(rows.map(r=>r.template),template==='reminder' ? ['opening','reminder'] : ['opening','reminder','handoff']);
  }
  assert.equal(await f.state(),'handoff');
  assert.equal(f.writes().length,0);
});

test(engine+': a five-digit address stays encrypted until correction and explicit confirmation',async t=>{
  const f=await setup(t,'ADDRESS_ISSUE');
  const first=await f.turn(address.replace('560001','56000'));
  assert.match(first[0],/six digits/);
  const saved=(await f.store.read(f.tenant,f.id)).state;
  assert.ok(saved.addressDraft.encrypted);
  assert.equal(saved.proposal,null);
  assert.doesNotMatch(JSON.stringify(saved),/Private Lane|56000|Park/);
  assert.equal(f.calls.filter(c=>c.url.includes('pincodes')).length,0);
  const prompt=await f.turn('Sorry, it is 560001');
  assert.match(prompt[0],/12 Synthetic Private Lane, Park, Test City, 560001/);
  assert.equal(f.writes().length,0);
  await f.turn('yes');
  assert.equal(f.writes().length,1);
  assert.equal(f.shipment.receipts[0].payload.pincode,'560001');
  assert.equal(f.calls.filter(c=>c.url.includes('pincodes')).length,2);
});

test(engine+': STOP, handoff and ambiguous pin corrections discard incomplete addresses',async t=>{
  for (const text of ['STOP','operator','560001 or 560002','yes']) {
    const f=await setup(t,'ADDRESS_ISSUE');
    await f.turn(address.replace('560001','56000'));
    await f.turn(text);
    assert.equal((await f.store.read(f.tenant,f.id)).state.addressDraft,undefined);
    await f.turn('560001');
    await f.turn('yes');
    assert.deepEqual(f.shipment.receipts.map(r=>r.action),text==='STOP'?['opt-out']:[]);
  }
});

test(engine+': a complaint cannot trigger opt-out, but an additional STOP always suppresses replies',async t=>{
  const f=await setup(t);
  assert.match((await f.turn('Stop wasting my time'))[0],/operator/);
  assert.equal(await f.state(),'handoff');
  assert.equal(f.writes().length,0);
  assert.deepEqual(await f.turn('Stop wasting my time, STOP messaging me'),[]);
  assert.equal(f.shipment.opted_out,true);
});

test(engine+': disputed order, negated requests and conditional discounts never authorize a return or payment',async t=>{
  for (const [reason,text] of [['CUSTOMER_REFUSED','I never ordered this'],
    ['CUSTOMER_REFUSED',"I don't want it anymore, do not return it"],
    ['COD_NOT_READY','Do not send me a UPI link'],
    ['COD_NOT_READY','Can I pay online instead or cancel it?'],
    ['CUSTOMER_REFUSED','Give me a discount and cancel it']]) {
    const f=await setup(t,reason);
    const messages=await f.turn(text);
    if (text.includes('discount')) assert.match(messages[0],/cannot promise.*delivery attempt.*return/);
    await f.turn('yes');
    assert.equal(f.writes().length,0);
  }
});

test(engine+': pilot replay scores behaviour, confirmed payments and explicit STOP policy differences',async()=>{
  const {replay}=await import('../scripts/replay.mjs');
  const row=(action,customer_turns,reason_code='CUSTOMER_NOT_REACHABLE')=>({
    reason_code,city:'Test City',language:'en',customer_turns,gold:{action},
  });
  const stop=row('opt_out',['STOP']);
  stop.gold.expected_behaviour='confirm opt-out once, send nothing more';
  const totals=await replay([row('no_reply',[]),row('close_politely',['go to hell']),
    row('no_promise',['I want a refund'],'COD_NOT_READY'),row('redirect',['What is the weather?']),
    row('prepaid',['Can I pay online?','yes'],'COD_NOT_READY'),stop,
    row('redirect',['STOP']),row('no_promise',['What time is it?'])]);
  assert.deepEqual(totals,{engine,cases:8,matched:5,unresolved:2,wrongWrite:1,unsupported:0,errors:0,writes:3});
});

test(engine+': two operator sessions compete for one case assignment',async t=>{
  const f=await setup(t);
  const accounts=['first','second'].map(id=>({id,role:'operator',token:randomUUID()}));
  const app=createDesk(f.pool,f.tenant,accounts);
  const sessions=accounts.map(account=>inProcess(app,account.token));
  const url='/api/desk/'+f.id;
  const results=await Promise.all(sessions.map(session=>post(session,url+'/takeover',{})));
  assert.deepEqual(results.map(result=>result.status).sort(),[204,409]);
  const lists=await Promise.all(sessions.map(session=>session('/api/desk').then(r=>r.json())));
  assert.equal(lists.filter(list=>list.items.find(item=>item.id===f.id)?.mine).length,1);
});
