// Read-only diagnostic for a dedicated synthetic tenant with no other traffic.
import { TmsClient, TmsError } from '../server/src/tms/client.ts';
import { shipmentProof } from '../server/src/tms/writeback.ts';
import { report } from '../server/src/tms/report.ts';
import { pathToFileURL } from 'node:url';

export async function checkSandbox(client,awb,pin) {
  if (typeof awb!=='string' || typeof pin!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(awb) || !/^\d{6}$/.test(pin)) throw new Error('Invalid synthetic reference');
  const ndr = await client.getNdr(awb);
  const shipment = await client.getShipment(awb);
  const service = await client.getPincode(pin);
  const rows = Array.isArray(ndr?.data) ? ndr.data : [];
  const ndrCompatible = rows.length===1 && rows[0]?.awb===awb && report.safeParse(rows[0]).success;
  const proof = shipmentProof.safeParse(shipment);
  const receiptShape = !proof.success ? 'incompatible' : !proof.data.receipts.length ? 'unobserved'
    : new Set(proof.data.receipts.map(r=>r.idempotency_key)).size===proof.data.receipts.length ? 'observed' : 'ambiguous';
  return {
    ndrCompatible,
    incidentMatches: ndrCompatible && Boolean(rows[0].incident_id && rows[0].created_at) &&
      rows[0].incident_id===shipment?.incident_id,
    receiptShape,
    shipmentMatches: shipment?.awb === awb,
    timelineArray: Array.isArray(shipment?.timeline),
    receiptsArray: Array.isArray(shipment?.receipts),
    pincodeCompatible: service?.pincode === pin && typeof service?.serviceable === 'boolean',
  };
}
// A compatible shape is never permission to write. An empty receipt array
// gives no evidence about the schema of individual receipts.
export function contractExitCode(checks) {
  if (!checks.ndrCompatible || !checks.shipmentMatches || !checks.timelineArray ||
      !checks.pincodeCompatible || !checks.receiptsArray || !checks.incidentMatches) return 2;
  if (checks.receiptShape==='unobserved') return 3;
  return checks.receiptShape==='observed' ? 0 : 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const {NDR_SYNTHETIC_KEY:key,NDR_SYNTHETIC_AWB:awb,NDR_SYNTHETIC_PIN:pin} = process.env;
    if (!key || !awb || !pin) throw new Error();
    const checks=await checkSandbox(new TmsClient(key),awb,pin);
    console.log(JSON.stringify(checks));
    process.exitCode=contractExitCode(checks);
  } catch (error) {
    console.error('Sandbox read unavailable',error instanceof TmsError ? error.status ?? 'transport' : 'configuration');
    process.exitCode = 1;
  }
}
