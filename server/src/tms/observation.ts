import { z } from 'zod';
import type { Action } from './client.ts';

// Observations help an operator inspect a sandbox response. They do not
// establish which write produced the state.
export function sandboxObservation(raw:unknown, awb:string, action:Action, payload:Record<string,unknown>) {
  const parsed=z.object({awb:z.string(),status:z.string(),payment_mode:z.string(),
    opted_out:z.boolean(),timeline:z.array(z.object({event:z.string()})),
    next_attempt:z.unknown(),address:z.unknown()}).safeParse(raw);
  if (!parsed.success || parsed.data.awb!==awb) return 'unavailable';
  const s=parsed.data;
  const event={reattempt:'REATTEMPT_SCHEDULED',address:'ADDRESS_UPDATED',
    'payment-mode':'PAYMENT_LINK_SENT',rto:'RTO_CONFIRMED','opt-out':'CUSTOMER_OPTED_OUT'}[action];
  if (!s.timeline.some(e=>e.event===event)) return 'different';
  let matches=false;
  switch (action) {
    case 'reattempt': {
      const next=z.object({date:z.string(),slot:z.string()}).safeParse(s.next_attempt);
      matches=s.status==='REATTEMPT_SCHEDULED' && next.success &&
        next.data.date===payload.date && next.data.slot===payload.slot;
      break;
    }
    case 'address': {
      const address=z.object({line1:z.string(),landmark:z.string(),city:z.string(),pincode:z.string()}).safeParse(s.address);
      matches=address.success && Object.entries(address.data).every(([key,value])=>payload[key]===value);
      break;
    }
    case 'payment-mode': matches=s.payment_mode==='PREPAID_PENDING' && payload.mode==='prepaid'; break;
    case 'rto': matches=s.status==='RTO_CONFIRMED'; break;
    case 'opt-out': matches=s.opted_out; break;
  }
  return matches ? 'matching' : 'different';
}
