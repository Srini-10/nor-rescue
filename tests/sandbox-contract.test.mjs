import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSandbox, contractExitCode } from '../scripts/check-sandbox.mjs';
import { TmsClient } from '../server/src/tms/client.ts';

test('read-only probe distinguishes absent, empty, duplicate and compatible evidence',async()=>{
  const ndr={awb:'SYNTHETIC_AWB',incident_id:'INCIDENT',created_at:'2026-12-24T12:00:00Z',
    reason:'COD_NOT_READY',city:'Test City',status:'open',opted_out:false,language:'hi'};
  const shipment={awb:ndr.awb,incident_id:ndr.incident_id,timeline:[]};
  const client={
    getNdr:async()=>({data:[ndr]}),getShipment:async()=>shipment,
    getPincode:async pincode=>({pincode,serviceable:true}),
  };
  const probe=async()=>contractExitCode(await checkSandbox(client,ndr.awb,'560001'));
  const receipt={idempotency_key:'sensitive',action:'payment-mode',payload:{mode:'prepaid'},outcome:'applied'};
  assert.equal(await probe(),2);
  shipment.receipts=[];
  assert.equal(await probe(),3);
  shipment.receipts=[receipt,receipt];
  assert.equal(await probe(),2);
  shipment.receipts=[{...receipt,outcome:'pending'}];
  assert.equal(await probe(),2);
  shipment.receipts=[receipt];
  assert.equal(await probe(),0);
  assert.doesNotMatch(JSON.stringify(await checkSandbox(client,ndr.awb,'560001')),/INCIDENT|sensitive|560001|SYNTHETIC_AWB|Test City/);
  shipment.incident_id='replacement';
  assert.equal(await probe(),2);
  await assert.rejects(checkSandbox(client,undefined,'560001'));
});

test('coordinated transport emits the five documented shipment requests, one attempt each',async()=>{
  const calls=[];
  const client=new TmsClient('fixture-secret',{fetch:async(url,init)=>{
    calls.push({url:new URL(url).pathname,body:JSON.parse(init.body),key:init.headers['Idempotency-Key']});
    assert.equal(init.method,'POST');
    assert.equal(init.headers.Authorization,'Bearer fixture-secret');
    assert.equal(init.redirect,'error');
    return new Response(null,{status:500});
  }});
  const bodies={
    reattempt:{date:'2026-12-25',slot:'morning',note:''},
    address:{line1:'12 Test Lane',landmark:'Park',city:'Test City',pincode:'560001'},
    'payment-mode':{mode:'prepaid'},rto:{reason:'customer requested return'},'opt-out':{},
  };
  for (const [action,payload] of Object.entries(bodies)) {
    await client.dispatchOnce(async()=>({action,payload,awb:'TEST',idempotency_key:'stable-'+action}));
  }
  await client.dispatchOnce(async()=>null);
  assert.deepEqual(calls,Object.entries(bodies).map(([action,body])=>({
    url:'/v1/shipments/TEST/'+action,body,key:'stable-'+action,
  })));
});
