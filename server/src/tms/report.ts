import { z } from 'zod';
import type { TmsClient } from './client.ts';

// Strict synthetic data contract. No live transport or inferred tenant from an AWB.
export const report = z.object({
  incident_id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  created_at: z.iso.datetime({offset:true}).optional(),
  awb: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), status: z.literal('open'), opted_out: z.literal(false),
  reason: z.enum(['ADDRESS_ISSUE','CUSTOMER_NOT_REACHABLE','FUTURE_DELIVERY_REQUESTED','COD_NOT_READY','CUSTOMER_REFUSED']),
  language: z.enum(['en','hinglish','hi','ta']), city: z.string().trim().min(1).max(100),
});

// The sandbox feed omits the shipment opt-out flag and uses nested fields.
// A feed row is only a candidate until the shipment has been checked.
const sandboxRow = z.object({
  ndr_id:report.shape.incident_id.unwrap(),
  awb:report.shape.awb,
  reason_code:report.shape.reason,
  status:z.string().optional(),
  customer:z.object({preferred_language:z.string().nullable().optional()}),
  address:z.object({city:report.shape.city}),
});

export async function normalizeReport(tms:TmsClient, value:unknown, fromOpenFeed=false) {
  if (tms.contract === 'simulator') {
    const parsed=report.safeParse(value);
    return parsed.success ? parsed.data : null;
  }
  const parsed=sandboxRow.safeParse(value);
  if (!parsed.success) return null;
  const row=parsed.data;
  if ((!fromOpenFeed && !row.status) || (row.status && row.status.toLowerCase() !== 'open')) return null;
  const shipment=z.object({awb:z.string(),opted_out:z.literal(false)}).safeParse(await tms.getShipment(row.awb));
  if (!shipment.success || shipment.data.awb !== row.awb) return null;
  const language = report.shape.language.safeParse((row.customer.preferred_language ?? 'en').toLowerCase());
  if (!language.success) return null;
  return report.parse({incident_id:row.ndr_id,awb:row.awb,status:'open',opted_out:false,
    reason:row.reason_code,language:language.data,city:row.address.city});
}

export async function openReport(tms: TmsClient, awb: string) {
  const raw = await tms.getNdr(awb);
  if (!raw || typeof raw !== 'object' || !('data' in raw) || !Array.isArray(raw.data) || raw.data.length !== 1) return null;
  const result=await normalizeReport(tms,raw.data[0]);
  return result?.awb === awb ? result : null;
}
