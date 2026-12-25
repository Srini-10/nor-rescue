import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { createRescue } from '../rescue.ts';
import { syntheticTms, type Fixture } from './tms.ts';

// Both local desk launchers exercise the same service, including a missing
// receipt. Only the local simulator enables the optional customer-turn control.
export async function seedDesk(pool: Pool, tenant: string) {
  const cases: [Fixture['reason'],Fixture['language'],string[]][] = [
    ['CUSTOMER_NOT_REACHABLE','en',[]],
    ['ADDRESS_ISSUE','hi',['STOP']],
    ['COD_NOT_READY','en',['switch to prepaid','yes']],
    ['CUSTOMER_REFUSED','ta',['வேண்டாம்']],
    ['FUTURE_DELIVERY_REQUESTED','hinglish',['aaj shaam']],
    ['CUSTOMER_NOT_REACHABLE','hi',['कल सुबह']],
    ['COD_NOT_READY','en',['switch to prepaid','yes']],
    ['ADDRESS_ISSUE','en',['operator']],
  ];
  const fixtures = cases.map(([reason,language],i) => ({
    awb:'DEMO-'+(4801+i), city:'Test City', reason, language, incident_id:'EX-'+i,
    created_at:new Date(Date.now()-(i+1)*300000).toISOString(),
  }));
  const key=randomUUID();
  const fake=syntheticTms(key,fixtures);
  const delayed=fixtures[6].awb;
  let hideReceipt=true;
  const service=createRescue({pool,tenant,key,dispatcher:{dispatch:(_,work)=>work()},
    transport:async (url,init)=>{
      const response=await fake.transport(url,init);
      if (hideReceipt && init?.method==='GET' && new URL(String(url)).pathname==='/v1/shipments/'+delayed) {
        hideReceipt=false;
        return Response.json({...await response.json(),receipts:[]});
      }
      return response;
    },
  });
  for (const [i,fixture] of fixtures.entries()) {
    const {conversation_id}=await service.hooks.start({awb:fixture.awb,tms_api_key:key});
    for (const text of cases[i][2]) await service.hooks.turn(conversation_id,text);
  }
  Object.assign(fake.shipments.get(fixtures[2].awb)!,{delivery_outcome:'delivered'});
  await service.outcomes();
  return service;
}
