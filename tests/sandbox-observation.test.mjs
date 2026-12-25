import test from 'node:test';
import assert from 'node:assert/strict';
import { sandboxObservation } from '../server/src/tms/observation.ts';

const shipment={awb:'TEST',status:'NDR',payment_mode:'COD',opted_out:false,
  next_attempt:null,address:{line1:'12 Test Lane',landmark:'Park',city:'Test City',pincode:'560001'},
  timeline:[{event:'DELIVERY_FAILED'}]};
test('sandbox observations compare visible state without asserting write attribution',()=>{
  const cases=[
    ['reattempt',{date:'2026-12-25',slot:'morning',note:''},
      {status:'REATTEMPT_SCHEDULED',next_attempt:{date:'2026-12-25',slot:'morning'}},'REATTEMPT_SCHEDULED'],
    ['address',shipment.address,{},'ADDRESS_UPDATED'],
    ['payment-mode',{mode:'prepaid'},{payment_mode:'PREPAID_PENDING'},'PAYMENT_LINK_SENT'],
    ['rto',{reason:'customer requested return'},{status:'RTO_CONFIRMED'},'RTO_CONFIRMED'],
    ['opt-out',{}, {opted_out:true},'CUSTOMER_OPTED_OUT'],
  ];
  for (const [action,payload,changes,event] of cases) {
    const raw={...shipment,...changes,timeline:[...shipment.timeline,{event}]};
    assert.equal(sandboxObservation(raw,'TEST',action,payload),'matching');
    assert.equal(sandboxObservation(raw,'OTHER',action,payload),'unavailable');
    assert.equal(sandboxObservation({...raw,timeline:[]},'TEST',action,payload),'different');
  }
  assert.equal(sandboxObservation({...shipment,timeline:[{event:'ADDRESS_UPDATED'}]},'TEST','address',
    {...shipment.address,pincode:'123456'}),'different');
  assert.equal(sandboxObservation({},'TEST','rto',{}),'unavailable');
});
