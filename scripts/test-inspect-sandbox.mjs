import assert from 'node:assert/strict';
import { inspectSandbox } from './inspect-sandbox.mjs';
const secret='PRIVATE-TOKEN';
const row={awb:'PRIVATE-AWB',customer_name:'PRIVATE-NAME',ndr_id:'PRIVATE-ID',reason_code:'PRIVATE-REASON'};
const calls=[];
const report=await inspectSandbox(async(url,init)=>{
  calls.push(init.method);
  assert.equal(init.redirect,'error');
  const {pathname,searchParams}=new URL(url);
  if (pathname==='/v1/sandbox/tenants') {
    assert.equal(init.method,'POST');
    assert.equal(init.headers.Authorization,undefined);
    return Response.json({api_key:secret});
  }
  assert.equal(init.headers.Authorization,'Bearer '+secret);
  if (pathname==='/v1/ndr') return Response.json({items:[row],next_page:searchParams.get('page')==='1'?2:null});
  if (pathname==='/v1/shipments/'+row.awb) return Response.json({...row,timeline:[{type:'PRIVATE-EVENT',details:'PRIVATE'}]});
  assert.equal(pathname,'/v1/pincodes/560001');
  return Response.json({pincode:'560001',serviceable:true});
});
assert.deepEqual(calls,['POST','GET','GET','GET','GET','GET']);
assert.equal(report.stage,'complete');
assert.equal(report.contractCode,2);
assert.deepEqual(report.timelineEntry,{type:'string',details:'string'});
assert.doesNotMatch(JSON.stringify(report),/PRIVATE|560001/);
let attempts=0;
const failed=await inspectSandbox(async()=>{attempts++;throw new Error(secret);});
assert.equal(attempts,1);
assert.equal(failed.stage,'tenant');
assert.doesNotMatch(JSON.stringify(failed),/PRIVATE/);
console.log('Mock sandbox inspection passed, including redaction and no tenant retry.');
