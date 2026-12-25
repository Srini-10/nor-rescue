import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { database, engine } from './database.mjs';
import { inProcess } from './http.mjs';
import { ConversationStore } from '../server/src/db/conversation-store.ts';
import { createDesk } from '../server/src/http/desk.ts';

// Run the actual client against Express. This DOM double has no layout engine.
class Element {
  children = [];
  dataset = {};
  value = '';
  append(...args) { this.children.push(...args); }
  focus() { this.focused=true; }
  prepend(...args) { this.children.unshift(...args); }
  add(option) { this.append(option); }
  replaceChildren(...args) { this.children = args; }
  setAttribute(key,value) { this[key] = value; }
}
test(engine+': desk JS signs in, filters, refreshes, takes over and signs out',async t => {
  const pool = await database();
  t.after(()=>pool.end());
  const tenant=randomUUID(), token=randomUUID();
  const store=new ConversationStore(pool);
  for (const reason of ['ADDRESS_ISSUE','COD_NOT_READY']) {
    await store.create(tenant,randomUUID(),{reason,language:'en',city:'Test City'});
  }
  const api = inProcess(createDesk(pool,tenant,token));
  let failure;
  const fetch=(...args)=>failure ? Promise.resolve(new Response(null,{status:failure})) : api(...args);
  const html = await (await fetch('/')).text();
  const ids = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  let timer, signedOut=false, approve=false;
  const document = {getElementById:id=>ids[id],createElement:()=>new Element()};
  runInNewContext(await readFile('server/desk/desk.js','utf8'),{
    fetch,document,Option:Element,URLSearchParams,confirm:()=>approve,
    location:{reload:()=>{signedOut=true;}},setInterval:callback=>{timer=callback;},
  });
  const wait = async predicate => {
    for(let n=0;n<100 && !predicate();n++) await new Promise(resolve=>setTimeout(resolve,5));
    assert.ok(predicate());
  };
  const login = value => { ids.token.value=value; ids.login.onsubmit({preventDefault(){}}); };
  login('invalid');
  await wait(()=>ids.notice.textContent?.includes('token'));
  assert.equal(ids.token.value,'');
  login(token);
  await wait(()=>ids.queue.children.length===2);
  ids.suffix.value='12';
  ids.suffix.oninput();
  assert.equal(ids.suffixHelp.hidden,false);
  assert.equal(ids.takeover.disabled,true);
  ids.suffix.value='';
  ids.suffix.oninput();
  ids.suffix.onchange();
  await wait(()=>ids.suffixHelp.hidden && ids.takeover.disabled===false);
  ids.reason.value='ADDRESS_ISSUE';
  ids.reason.onchange();
  await wait(()=>ids.queue.children.length===1);
  assert.match(ids.context.textContent,/Address issue/);
  await ids.takeover.onclick();
  assert.equal(ids.takeover.disabled,false);
  approve=true;
  await ids.takeover.onclick();
  assert.equal(ids.takeover.textContent,'Taken over');
  assert.equal(ids.takeover.disabled,true);
  assert.match(ids.context.textContent,/Taken over/);
  assert.equal(ids.activity.children.at(-1).children[1].textContent,'Operator took over');
  await ids.clarify.onclick();
  assert.match(ids.preview.textContent,/updated details/);
  assert.match(ids.activity.children.at(-1).children[1].textContent,/Draft prepared/);
  assert.equal(ids.deliver.hidden,false);
  await ids.deliver.onclick();
  assert.equal(ids.deliver.hidden,true);
  assert.equal(ids.inbox.children.length,2);
  assert.equal(ids.pilot.children.length,6);
  const original=ids.queue.children[0].dataset.id;
  document.activeElement=ids.queue.children[0];
  await store.create(tenant,randomUUID(),{reason:'ADDRESS_ISSUE',language:'hi',city:'Test City'});
  timer();
  await wait(()=>ids.queue.children.length===2);
  assert.equal(ids.takeover.disabled,true);
  assert.equal(ids.queue.children.find(c=>c.dataset.id===original).focused,true);
  await ids.review.onclick();
  assert.equal(ids.deliver.hidden,false);
  failure=503;
  timer();
  await wait(()=>ids.sync.textContent.includes('failed'));
  assert.equal(ids.draft.hidden,true);
  assert.equal(ids.preview.textContent,'');
  failure=undefined;
  await store.stop(tenant,original,new Date());
  timer();
  await wait(()=>ids.takeover.textContent==='Opted out');
  assert.equal(ids.queue.children.find(c=>c.dataset.id===original).children[2].textContent,'Opted out');
  assert.equal(ids.draft.hidden,true);
  failure=401;
  timer();
  await wait(()=>!ids.login.hidden);
  assert.equal(ids.workspace.hidden,true);
  assert.equal(ids.queue.children.length,0);
  assert.equal(ids.inbox.children.length,0);
  assert.equal(ids.activity.children.length,0);
  assert.equal(ids.shipment.textContent,'');
  failure=undefined;
  login(token);
  await wait(()=>ids.queue.children.length===3);
  ids.logout.onclick();
  assert.equal(ids.queue.children.length,0);
  assert.ok(signedOut);
});

test(engine+': local desk processes simulated customer turns through the rescue workflow',async t=>{
  const {seedDesk}=await import('../server/src/synthetic/desk.ts');
  const {post}=await import('./http.mjs');
  const pool=await database();
  t.after(()=>pool.end());
  const tenant=randomUUID(),token=randomUUID();
  const service=await seedDesk(pool,tenant);
  const api=inProcess(createDesk(pool,tenant,token,id=>service.worker.reconcile(id),
    (id,text)=>service.hooks.turn(id,text)),token);
  const queue=await (await api('/api/desk')).json();
  assert.equal(queue.canSimulate,true);
  const row=queue.items.find(item=>item.suffix==='4801');
  const url='/api/desk/'+row.id+'/simulate';
  const today=new Date(Date.now()+19800000);
  let date=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate()+1));
  if (date.getUTCDay()===0) date=new Date(date.getTime()+86400000);
  const html=await readFile('server/desk/index.html','utf8');
  const ids=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  const document={getElementById:id=>ids[id],createElement:()=>new Element()};
  runInNewContext(await readFile('server/desk/desk.js','utf8'),{
    fetch:api,document,Option:Element,URLSearchParams,confirm:()=>true,
    location:{reload(){}},setInterval(){},
  });
  ids.token.value=token;
  ids.login.onsubmit({preventDefault(){}});
  for(let n=0;n<100 && !ids.queue.children.length;n++) await new Promise(resolve=>setTimeout(resolve,5));
  const button=ids.queue.children.find(item=>item.dataset.id===row.id);
  assert.ok(button);
  button.onclick();
  for(let n=0;n<100 && ids.shipment.textContent!=='Shipment •• 4801';n++) await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(ids.simulator.hidden,false);
  ids.customerText.value=date.toISOString().slice(0,10)+' morning';
  await ids.customerForm.onsubmit({preventDefault(){}});
  assert.equal(ids.turns.children.length,2);
  assert.match(ids.turns.children[1].textContent,/confirm/i);
  const confirmed=await (await post(api,url,{text:'yes'})).json();
  assert.match(confirmed.messages[0].text,/confirmed/i);
  const stopped=await (await post(api,url,{text:'STOP'})).json();
  assert.deepEqual(stopped.messages,[]);
  const detail=await (await api('/api/desk/'+row.id)).json();
  assert.ok(detail.activity.some(event=>event.kind==='stop'));
  assert.equal((await post(api,url,{text:''})).status,400);
  const withoutSimulator=inProcess(createDesk(pool,tenant,token),token);
  assert.equal((await post(withoutSimulator,url,{text:'yes'})).status,404);
});

test(engine+': both demo launchers seed an independent delivery and a recoverable missing receipt',async t=>{
  const {seedDesk}=await import('../server/src/synthetic/desk.ts');
  const {post}=await import('./http.mjs');
  const pool=await database();
  t.after(()=>pool.end());
  const tenant=randomUUID(),token=randomUUID();
  const service=await seedDesk(pool,tenant);
  const desk=inProcess(createDesk(pool,tenant,token,id=>service.worker.reconcile(id)),token);
  const all=await (await desk('/api/desk')).json();
  assert.equal(all.metrics.total,8);
  assert.equal(all.metrics.uncertain,1);
  assert.equal(all.pilot.delivered,1);
  const untouched=all.items.find(row=>row.suffix==='4801');
  const opening=await (await desk('/api/desk/'+untouched.id)).json();
  for (const timestamp of [untouched.updated_at,opening.inbox[0].at,opening.activity[0].occurred_at]) {
    assert.match(timestamp,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(Number.isFinite(Date.parse(timestamp)));
  }
  const shipped=all.items.find(row=>row.suffix==='4803');
  assert.equal((await (await desk('/api/desk/'+shipped.id)).json()).outcome,'delivered');
  const pending=await (await desk('/api/desk?uncertain=true')).json();
  assert.equal(pending.items.length,1);
  assert.equal(pending.items[0].suffix,'4807');
  const url='/api/desk/'+pending.items[0].id;
  assert.deepEqual(await (await post(desk,url+'/reconcile',{})).json(),{checked:1,settled:1});
  assert.deepEqual(await (await post(desk,url+'/reconcile',{})).json(),{checked:0,settled:0});
  const detail=await (await desk(url)).json();
  assert.equal(detail.outcome,null);
  assert.deepEqual(detail.activity.filter(e=>e.source==='tms').map(e=>e.kind),['pending','in_flight','uncertain','succeeded']);
  assert.equal((await post(desk,'/api/eval/conversations',{})).status,404);
});
