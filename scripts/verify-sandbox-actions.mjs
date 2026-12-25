// Explicit synthetic-only integration check. Never retries a write.
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
const base='https://d2fx6o52qv8n2b.cloudfront.net';
if (process.argv[2]!=='--create-synthetic-tenant-and-test') {
  console.error('Explicit synthetic tenant and action test flag required.');
  process.exit(1);
}
const report={stage:'tenant',actions:[]};
try {
  const tenant=await fetch(base+'/v1/sandbox/tenants',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({name:'ndr-actions-'+randomUUID()}),
    signal:AbortSignal.timeout(15000),redirect:'error'});
  report.tenantStatus=tenant.status;
  if (!tenant.ok) throw Error('tenant unavailable');
  const t=await tenant.json();
  const key=t.api_key??t.key??t.data?.api_key??t.data?.key;
  if (typeof key!=='string') throw Error('tenant key unavailable');
  const request=async(path,body,token)=>{
    const headers={authorization:'Bearer '+key};
    if (body!==undefined) { headers['content-type']='application/json'; headers['idempotency-key']=token; }
    const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers,
      body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
    const json=await res.json().catch(()=>null);
    return {status:res.status,json};
  };
  report.stage='reads';
  const page=await request('/v1/ndr?status=open&page=1&per_page=50');
  if (page.status!==200 || !Array.isArray(page.json?.data) || page.json.data.length<5) throw Error('feed unavailable');
  const rows=page.json.data;
  const shape=o=>o && typeof o==='object'?Object.fromEntries(Object.entries(o).map(([k,v])=>[k,Array.isArray(v)?'array':v===null?'null':typeof v])):typeof o;
  const codes={};
  for (const r of rows) codes[r.reason_code]=(codes[r.reason_code]??0)+1;
  report.feed={count:rows.length,nextPage:page.json.next_page!==null,reasonCounts:codes,
    languages:[...new Set(rows.map(r=>r.customer?.preferred_language??null))],
    sample:shape(rows[0]),customer:shape(rows[0].customer),address:shape(rows[0].address)};
  const pin=await request('/v1/pincodes/560001');
  report.serviceability={status:pin.status,shape:shape(pin.json),serviceable:pin.json?.serviceable};
  let destination;
  for (const row of rows.slice(0,12)) {
    const check=await request('/v1/pincodes/'+encodeURIComponent(row.address.pincode));
    if (check.json?.serviceable === true) {
      destination={city:row.address.city,pincode:row.address.pincode};
      break;
    }
  }
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const date=new Date(today+'T00:00:00Z');
  if (date.getUTCDay()===0) date.setUTCDate(date.getUTCDate()+1);
  const bodies={reattempt:{date:date.toISOString().slice(0,10),slot:'morning',note:''},
    address:{line1:'12 Test Lane',landmark:'Test Park',...(destination ?? {city:'Bengaluru',pincode:'560001'})},
    'payment-mode':{mode:'prepaid'},rto:{reason:'customer requested return'},'opt-out':{}};
  report.stage='actions';
  for (const [action,body] of Object.entries(bodies)) {
    const row=rows[report.actions.length];
    const path='/v1/shipments/'+encodeURIComponent(row.awb);
    const token=randomUUID();
    const entry={action}; report.actions.push(entry);
    try {
      const post=await request(path+'/'+action,body,token);
      entry.status=post.status; entry.responseShape=shape(post.json);
    } catch { entry.status='uncertain'; }
    try {
      const read=await request(path);
      const s=read.json;
      entry.readStatus=read.status; entry.shipmentShape=shape(s);
      entry.shipmentStatus=s?.status; entry.paymentMode=s?.payment_mode;
      entry.optedOut=s?.opted_out; entry.nextAttemptShape=shape(s?.next_attempt);
      entry.timeline=Array.isArray(s?.timeline)?s.timeline.map(e=>({shape:shape(e),event:e.event,
        mentionsKey:JSON.stringify(e).includes(token)})):null;
      // A deliberate idempotency experiment only after the first action
      // returned success and its expected state was independently observed.
      if (action==='reattempt' && entry.status===200 &&
          s?.status==='REATTEMPT_SCHEDULED' && s?.next_attempt?.date===body.date &&
          s?.next_attempt?.slot===body.slot) {
        const repeat=await request(path+'/'+action,body,token);
        const after=await request(path);
        entry.idempotencyCheck={status:repeat.status,
          timelineUnchanged:JSON.stringify(after.json?.timeline)===JSON.stringify(s.timeline)};
      }
    } catch { entry.readStatus='unavailable'; }
  }
  report.stage='complete';
} catch { report.failure='request-or-response-unavailable'; process.exitCode=1; }
await writeFile('.cache/sandbox-actions.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
