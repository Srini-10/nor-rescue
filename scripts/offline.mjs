import { seedDesk } from '../server/src/synthetic/desk.ts';
import { schedule } from '../server/src/scheduler.ts';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { simulation } from '../server/src/synthetic/database.mjs';
import { syntheticTms } from '../server/src/synthetic/tms.ts';
import { createRescue } from '../server/src/rescue.ts';
import { createDesk } from '../server/src/http/desk.ts';
import { ConversationStore } from '../server/src/db/conversation-store.ts';
import { pilotReport } from '../server/src/metrics.ts';

const cases = [
  ['CUSTOMER_NOT_REACHABLE','en'],
  ['ADDRESS_ISSUE','en'],
  ['COD_NOT_READY','en'],
  ['CUSTOMER_REFUSED','en'],
  ['FUTURE_DELIVERY_REQUESTED','hi'],
  ['CUSTOMER_NOT_REACHABLE','ta'],
  ['COD_NOT_READY','hinglish'],
  ['ADDRESS_ISSUE','hi'],
];
const tenant = 'offline';
const pool = simulation();
const store = new ConversationStore(pool);
const key = randomUUID();
const fixtures = cases.map(([reason,language],i)=>({
  awb:'TEST-'+(8001+i),incident_id:'demo-'+i,reason,language,city:'Test City',
  created_at:new Date(Date.now()-(i+1)*300000).toISOString(),
}));
const fake = syntheticTms(key,fixtures);
const service = createRescue({pool,tenant,key,transport:fake.transport,dispatcher:{dispatch:(_,work)=>work()}});
const ids = [];
const help = 'Select /case 1–8 and type a synthetic customer reply. Commands include /queue, /inbox, /due, /takeover, /clarify, /review, /delivered, /returned, /metrics and /quit.';
let selected=0;

async function queue() {
  for (const [index,id] of ids.entries()) {
    const row=await store.read(tenant,id);
    console.log(index+1,row.reason,row.language,row.state.status,row.operator_owned?'operator':'');
  }
}
async function command(text) {
  const id=ids[selected];
  if (/^\/case [1-8]$/.test(text)) {
    selected=Number(text.slice(-1))-1;
    return command('/inbox');
  }
  if (text==='/queue') return queue();
  if (text==='/delivered' || text==='/returned') {
    const row=await store.read(tenant,id);
    const shipment=fake.shipments.get(row.awb);
    if (row.state.status!=='resolved' || shipment.delivery_outcome) return console.log('No pending delivery result');
    shipment.delivery_outcome=text.slice(1);
    console.log('Simulated delivery outcomes recorded',await service.outcomes());
    return;
  }
  if (text==='/metrics') return console.log(await pilotReport(pool,tenant));
  if (text==='/inbox') {
    const row=await store.read(tenant,id);
    console.log('Case',selected+1,row.state.status);
    for (const message of await store.inbox(tenant,id)) console.log(message.source,message.text);
    return;
  }
  if (text==='/due') {
    const {due_at}=await store.read(tenant,id);
    if (due_at) await store.due(tenant,id,due_at);
    return command('/inbox');
  }
  if (text==='/takeover') return console.log(await store.takeover(tenant,id) ? 'Taken over' : 'Unavailable');
  if (text==='/clarify' || text==='/review') {
    const kind=text.slice(1);
    const preview=await store.prepareReply(tenant,id,kind);
    if (preview && await store.deliverTemplate(tenant,id,kind,'local')) console.log('Demo inbox',preview);
    else console.log('Unavailable or already delivered');
    return;
  }
  if (text.startsWith('/') || !text) return console.log(help);
  const result=await service.hooks.turn(id,text);
  const row=await store.read(tenant,id);
  for (const {text:reply} of result.messages) {
    console.log(row.state.proposal?.kind==='address' ? 'Confirm the synthetic address? Details hidden in terminal.' : reply);
  }
  console.log('Case',selected+1,row.state.status,'· simulated receipts',fake.shipments.get(row.awb).receipts.length);
}

async function run() {
  if (process.argv.includes('--desk')) {
    const token = process.env.NDR_DESK_TOKEN;
    const accounts = process.env.NDR_DESK_ACCOUNTS;
    if (!accounts && !token) throw new Error('Set a disposable desk credential');
    const deskService=await seedDesk(pool,tenant);
    const app=createDesk(pool,tenant,accounts ? JSON.parse(accounts) : token,
      id=>deskService.worker.reconcile(id),(id,text)=>deskService.hooks.turn(id,text));
    const port=Number(process.env.NDR_DESK_PORT ?? 4317);
    const server=app.listen(port,'127.0.0.1');
    await once(server,'listening');
    console.log('Synthetic desk on http://127.0.0.1:'+port);
    const interval=Number(process.env.NDR_DEMO_SWEEP_MS ?? 30000);
    if (!Number.isSafeInteger(interval) || interval<1000) throw new Error('Invalid demo sweep interval');
    const scheduler=schedule(deskService.jobs,name=>console.error('Synthetic job failed',name),interval);
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>server.close());
    await once(server,'close');
    await scheduler.stop();
    return;
  }
  for (const row of fixtures) {
    const start=await service.hooks.start({awb:row.awb,tms_api_key:key});
    ids.push(start.conversation_id);
  }
  console.log('NDR Rescue · temporary synthetic session · no external delivery');
  console.log(help);
  await queue();
  await command('/inbox');
  const input=createInterface({input:process.stdin,terminal:false});
  for await (const line of input) {
    if (line.trim()==='/quit') break;
    try { await command(line.trim()); }
    catch { console.log('Cannot process that input.'); }
  }
}
try { await run(); }
catch { console.error('Local session unavailable. Check Node, desk credentials and loopback permissions.'); process.exitCode=1; }
finally { await pool.end(); }
