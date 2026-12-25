// Explicit, standalone diagnostic. Never imported by a server or demo.
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { TmsClient, TmsError } from '../server/src/tms/client.ts';
import { checkSandbox, contractExitCode } from './check-sandbox.mjs';

const origin='https://d2fx6o52qv8n2b.cloudfront.net';
const fields=('data items results events ndr ndrs shipment shipments next_page page per_page total count pagination '+
  'id ndr_id incident_id awb status reason reason_code language preferred_language city created_at updated_at '+
  'attempted_at attempt_time last_attempt_at opted_out opt_out is_opted_out customer address delivery_address '+
  'destination_city pincode serviceable is_serviceable timeline history receipts action type event event_type '+
  'timestamp at ts details payload outcome idempotency_key mode payment_mode date slot').split(' ');
const kind=value=>value===null?'null':Array.isArray(value)?'array':typeof value;
function shape(value) {
  if (kind(value)!=='object') return kind(value);
  return Object.fromEntries(fields.filter(k=>Object.hasOwn(value,k)).map(k=>[k,kind(value[k])]));
}
function rows(value) {
  if (Array.isArray(value)) return value;
  for (const name of ['data','items','events','ndrs','results','ndr']) {
    if (Array.isArray(value?.[name])) return value[name];
  }
  return [];
}

export async function inspectSandbox(transport=fetch) {
  const result={stage:'tenant',shipmentWrites:0};
  try {
    // No retry on tenant creation, even on timeout. No API key is persisted.
    const response=await transport(origin+'/v1/sandbox/tenants',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'ndr-check-'+randomUUID()}),
    });
    result.tenantStatus=response.status;
    if (!response.ok) return result;
    const tenant=await response.json();
    const key=tenant?.api_key ?? tenant?.key ?? tenant?.data?.api_key ?? tenant?.data?.key;
    if (typeof key!=='string' || !/^[!-~]{1,4096}$/.test(key)) return result;
    const client=new TmsClient(key,{fetch:async(url,init)=>{
      if (init.method!=='GET' || new URL(url).origin!==origin) throw new Error();
      const response=await transport(url,init);
      // Retain field types even when strict pagination rejects this envelope.
      if (result.stage==='open-page' && response.ok) {
        const raw=await response.clone().json().catch(()=>null);
        result.page=shape(raw);
        result.record=shape(rows(raw)[0]);
      }
      return response;
    }});
    result.stage='open-page';
    const pages=client.openNdrPages();
    const page=(await pages.next()).value;
    const records=rows(page);
    result.page=shape(page);
    result.pageSize=records.length;
    const record=records.find(r=>typeof r?.awb==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(r.awb));
    result.record=shape(record ?? records[0]);
    if (!record) return result;
    const awb=record.awb;
    if (page.next_page!==null) {
      result.stage='second-page';
      const next=rows((await pages.next()).value);
      result.secondPageSize=next.length;
      result.repeatedFirstAwb=next.some(r=>r?.awb===awb);
    }
    result.stage='single-ndr';
    const ndr=await client.getNdr(awb);
    result.ndr=shape(ndr);
    result.singleRecord=shape(rows(ndr)[0] ?? ndr?.ndr ?? ndr?.data ?? ndr);
    result.stage='shipment';
    const shipment=await client.getShipment(awb);
    result.shipment=shape(shipment);
    const inner=shipment?.shipment ?? shipment?.data ?? shipment;
    result.shipmentRecord=shape(inner);
    result.timelineEntry=shape(inner?.timeline?.[0]);
    result.receiptEntry=shape(inner?.receipts?.[0]);
    result.stage='pincode';
    const pin='560001';
    const service=await client.getPincode(pin);
    result.pincode=shape(service);
    result.checks=await checkSandbox({getNdr:async()=>ndr,getShipment:async()=>shipment,getPincode:async()=>service},awb,pin);
    result.contractCode=contractExitCode(result.checks);
    result.stage='complete';
  } catch (error) {
    result.failure=error instanceof TmsError ? error.status ?? 'transport' : 'transport-or-format';
  }
  return result;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv.length!==3 || process.argv[2]!=='--create-synthetic-tenant') {
    console.error('No requests sent. Explicit --create-synthetic-tenant required.');
    process.exitCode=1;
  } else {
    const report=await inspectSandbox();
    console.log(JSON.stringify(report,null,2));
    process.exitCode=report.contractCode ?? 1;
  }
}
