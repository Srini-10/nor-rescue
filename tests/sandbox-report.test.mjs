import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeReport,openReport} from '../server/src/tms/report.ts';

const row={ndr_id:'NDR-123',awb:'TEST123',reason_code:'COD_NOT_READY',
  customer:{preferred_language:'hi'},address:{city:'Test City'}};
function client(shipment={awb:'TEST123',opted_out:false}) {
  return {contract:'sandbox',getShipment:async()=>shipment,
    getNdr:async()=>({data:[{...row,status:'open'}]})};
}
test('maps sandbox feed and single report using shipment opt-out evidence',async()=>{
  const expected={incident_id:'NDR-123',awb:'TEST123',status:'open',opted_out:false,
    reason:'COD_NOT_READY',language:'hi',city:'Test City'};
  assert.deepEqual(await normalizeReport(client(),row,true),expected);
  assert.deepEqual(await openReport(client(),'TEST123'),expected);
  assert.equal(await openReport(client(),'OTHER'),null);
});
test('rejects closed, opted-out, mismatched and unknown sandbox reports',async()=>{
  assert.equal(await normalizeReport(client(),{...row,status:'closed'}),null);
  assert.equal(await normalizeReport(client(),row),null);
  assert.equal(await normalizeReport(client({awb:'TEST123',opted_out:true}),row,true),null);
  assert.equal(await normalizeReport(client({awb:'OTHER',opted_out:false}),row,true),null);
  assert.equal(await normalizeReport(client(),{...row,reason_code:'UNKNOWN'},true),null);
  assert.equal(await normalizeReport(client(),{...row,customer:{preferred_language:'unknown'}},true),null);
});
test('uses English for missing language and leaves creation time unavailable',async()=>{
  const result=await normalizeReport(client(),{...row,customer:{preferred_language:null}},true);
  assert.equal(result.language,'en');
  assert.equal(result.created_at,undefined);
});
