import type { Pool } from 'pg';

import { z } from 'zod';

const observation=z.object({
  awb:z.string().min(1).max(128),
  incident_id:z.string().min(1).max(128),
  delivery_outcome:z.enum(['delivered','returned']),
  cost_paise:z.number().int().min(0).max(2147483647).optional(),
});

type Observation = {
  ndr_started_at: Date; contacted_at: Date | null; resolved_at: Date | null;
  delivery_outcome: 'delivered' | 'returned' | null; cost_paise: number | null;
  reattempt: boolean;
};

function median(values:number[]) {
  if (!values.length) return null;
  values.sort((a,b)=>a-b);
  const middle = Math.floor(values.length/2);
  return Math.round((values[middle]+values[Math.floor((values.length-1)/2)])/2);
}
function minutes(start:Date,end:Date | null) {
  if (!end) return null;
  const value=(new Date(end).getTime()-new Date(start).getTime())/60000;
  return value>=0 && Number.isFinite(value) ? value : null;
}

export function summarize(rows:Observation[]) {
  const contacts:number[]=[], resolutions:number[]=[];
  let returned=0, delivered=0, attempted=0, successful=0, costs=0, knownCosts=0;
  for (const row of rows) {
    const contact = minutes(row.ndr_started_at,row.contacted_at);
    if (contact !== null) contacts.push(contact);
    const resolution = minutes(row.ndr_started_at,row.resolved_at);
    if (resolution !== null) resolutions.push(resolution);
    if (row.cost_paise != null) { costs+=row.cost_paise; knownCosts++; }
    if (!row.delivery_outcome) continue;
    if (row.delivery_outcome==='returned') returned++;
    else delivered++;
    if (row.reattempt) {
      attempted++;
      if (row.delivery_outcome==='delivered') successful++;
    }
  }
  return {
    cases:rows.length, contacts:contacts.length, within30:contacts.filter(x=>x<=30).length,
    contactMinutes:median(contacts), resolutionMinutes:median(resolutions), resolved:resolutions.length,
    returned, delivered, attempted, successful,
    rupeesPerRescue:delivered && knownCosts===rows.length ? Math.round(costs/delivered)/100 : null,
  };
}

export async function pilotReport(pool:Pool,tenant:string,now = new Date()) {
  const start=new Date(now.getTime()-28*86400000);
  const {rows}=await pool.query<Observation>(`
    SELECT c.ndr_started_at,c.contacted_at,c.resolved_at,c.delivery_outcome,c.cost_paise,
      EXISTS(SELECT 1 FROM confirmed_write_operations w WHERE w.tenant_id=c.tenant_id
        AND c.id::text=split_part(w.decision_id,':',1) AND w.action='reattempt' AND w.state='succeeded') AS reattempt
    FROM conversations c WHERE tenant_id=$1 AND ndr_started_at BETWEEN $2 AND $3`,[tenant,start,now]);
  return summarize(rows);
}

// Import terminal outcomes independently from action acknowledgements. A new
// incident or conflicting result must never overwrite another observation.
export async function recordOutcome(pool:Pool,tenant:string,input:unknown) {
  const result = observation.safeParse(input);
  if (!result.success) return false;
  const {awb,incident_id,delivery_outcome,cost_paise} = result.data;
  const updated=await pool.query(`UPDATE conversations SET delivery_outcome=$4,cost_paise=COALESCE(cost_paise,$5)
    WHERE tenant_id=$1 AND awb=$2 AND incident_id=$3
      AND (delivery_outcome IS NULL OR delivery_outcome=$4)
      AND (cost_paise IS NULL OR $5::integer IS NULL OR cost_paise=$5)`,
    [tenant,awb,incident_id,delivery_outcome,cost_paise]);
  return updated.rowCount===1;
}
